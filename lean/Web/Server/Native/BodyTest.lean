import Server.Native.Handler
import Server.Native.Static
import ProcessGuard.Posix
import Std.Http.Server.Connection

open Std Async Web.Server.Native

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw <| IO.userError message

private def exercise (cancellation : Option CancellationReason) (expected : CloseReason)
    (operation : String) : IO Unit := do
  let parent ← CancellationContext.new
  let scope ← Scope.new parent
  let released ← IO.mkRef 0
  let full ← (Http.Body.Full.ofByteArray ByteArray.empty).block
  let raw : Http.Body.Any := { Http.Body.Any.ofBody full with
    close := released.modify (· + 1)
    recv := if operation == "error" then throw <| IO.userError "body failure" else full.recv }
  let owned ← (ScopedBody.own scope raw).block
  let body ← (ScopedBody.new scope owned 1024).block
  if let some reason := cancellation then parent.cancel reason
  match operation with
  | "close" => body.close.block
  | "recv" => discard <| body.recv.block
  | "tryRecv" => discard <| body.tryRecv.block
  | "selector" => discard <| (Selectable.one #[.case body.recvSelector pure]).block
  | "error" =>
    let failed ← try discard <| body.recv.block; pure false catch _ => pure true
    check failed "body error must remain observable"
  | _ => throw <| IO.userError "invalid body test operation"
  check ((← scope.reason) == some expected) (operation ++ " must preserve the cancellation reason")
  scope.watch.block
  body.close.block
  check ((← released.get) == 1) "body ownership must release exactly once"
  check ((← scope.reason) == some expected) "later cleanup must preserve the first close reason"

private def selectorFailure (stage : String) : IO Unit := do
  let scope ← Scope.new (← CancellationContext.new)
  let released ← IO.mkRef 0
  let full ← (Http.Body.Full.ofByteArray ByteArray.empty).block
  let error := IO.userError "selector failure"
  let source : Selector (Option Http.Chunk) := {
    tryFn := if stage == "poll" then throw error else pure none
    registerFn := fun waiter => do
      if stage == "register" then throw error
      waiter.race (pure ()) fun promise =>
        if stage == "unregister" then promise.resolve (.ok (some (Http.Chunk.ofByteArray "x".toUTF8)))
        else promise.resolve (.error error)
    unregisterFn := if stage == "unregister" then throw error else pure () }
  let raw := { Http.Body.Any.ofBody full with
    recvSelector := source
    close := released.modify (· + 1) }
  let body ← (ScopedBody.new scope (← (ScopedBody.own scope raw).block) 1024).block
  let receive := Selectable.one #[.case body.recvSelector pure]
  if stage == "unregister" then
    let some chunk ← receive.block | throw <| IO.userError "selector returned EOF"
    check (chunk.data == "x".toUTF8) "unregistration changed the delivered chunk"
  else
    let failed ← try discard <| receive.block; pure false catch caught => pure (toString caught == toString error)
    check failed s!"{stage} did not propagate the selector error"
  check ((← scope.reason) == some .failed && (← released.get) == 1) s!"{stage} did not immediately release the failed scope"
  body.close.block
  check ((← scope.reason) == some .failed && (← released.get) == 1) s!"{stage} cleanup changed on close"

private def registeredDelivery (chunk : Option Http.Chunk) (failUnregister : Bool)
    (onDelivery : ScopedBody → Async Unit) (expectOpen := false) : IO Unit := do
  let scope ← Scope.new (← CancellationContext.new)
  let released ← IO.mkRef 0
  let unregisteredWhileOpen ← IO.mkRef false
  let full ← (Http.Body.Full.ofByteArray ByteArray.empty).block
  let source : Selector (Option Http.Chunk) := {
    tryFn := pure none
    registerFn := fun waiter => waiter.race (pure ()) fun promise => promise.resolve (.ok chunk)
    unregisterFn := do
      unregisteredWhileOpen.set (!(← scope.isClosed))
      if failUnregister then throw <| IO.userError "unregistration failed" }
  let raw := { Http.Body.Any.ofBody full with
    recvSelector := source
    close := released.modify (· + 1) }
  let body ← (ScopedBody.new scope (← (ScopedBody.own scope raw).block) 1024).block
  let result ← (Selectable.one #[.case body.recvSelector fun delivered => do
    onDelivery body
    return delivered]).block
  let expected := if failUnregister then CloseReason.failed else .completed
  check (result.map (·.data) == chunk.map (·.data)) "registered delivery changed the chunk"
  check (← unregisteredWhileOpen.get) "registered delivery closed the scope before unregistration"
  if expectOpen then
    check (!(← scope.isClosed) && (← released.get) == 0) "a chunk alone completed the body"
    body.close.block
  check ((← scope.reason) == some expected && (← released.get) == 1) s!"registered delivery must release as {repr expected}"
  body.close.block
  check ((← scope.reason) == some expected && (← released.get) == 1) "close changed registered delivery cleanup"

private def nestedSelectors (failUnregister reuseSelector loseOuter : Bool) : IO Unit := do
  let scope ← Scope.new (← CancellationContext.new)
  let released ← IO.mkRef 0
  let first ← IO.mkRef true
  let loserRegistered ← IO.Promise.new
  let unregisters ← IO.mkRef 0
  let full ← (Http.Body.Full.ofByteArray ByteArray.empty).block
  let source : Selector (Option Http.Chunk) := {
    tryFn := pure none
    registerFn := fun waiter => do
      let outer ← first.swap false
      if outer == loseOuter then loserRegistered.resolve ()
      else
        let chunk := if outer then some (Http.Chunk.ofByteArray "x".toUTF8) else none
        waiter.race (pure ()) fun promise => promise.resolve (.ok chunk)
    unregisterFn := do
      unregisters.modify (· + 1)
      if (← unregisters.get) == 2 && failUnregister then throw <| IO.userError "outer unregistration failed" }
  let other : Selector Unit := {
    tryFn := pure none
    registerFn := fun waiter => background do
      await loserRegistered
      waiter.race (pure ()) fun promise => promise.resolve (.ok ())
    unregisterFn := pure () }
  let raw := { Http.Body.Any.ofBody full with
    recvSelector := source
    close := released.modify (· + 1) }
  let body ← (ScopedBody.new scope (← (ScopedBody.own scope raw).block) 1024).block
  let selector := body.recvSelector
  let nested : Async Unit := do
    let inner := if reuseSelector then selector else body.recvSelector
    if loseOuter then
      let chunk ← Selectable.one #[.case inner pure]
      check chunk.isNone "expected the inner EOF"
    else
      let won ← Selectable.one #[.case inner (fun _ => pure false), .case other (fun _ => pure true)]
      check won "the inner body selector must lose"
      body.close
    check ((← unregisters.get) == 1) "the inner body selector must unregister"
    check (!(← scope.isClosed)) "inner unregistration completed the outer selection"
    check ((← released.get) == (if loseOuter then 0 else 1)) "only explicit close should release before outer unregistration"
  if loseOuter then
    (Selectable.one #[.case selector (fun _ => throw <| IO.userError "the outer body selector must lose"),
      .case other (fun _ => nested)]).block
  else
    (Selectable.one #[.case selector fun chunk => do
      check (chunk.map (·.data) == some "x".toUTF8) "expected the outer chunk"
      nested]).block
  let expected := if failUnregister then CloseReason.failed else .completed
  check ((← unregisters.get) == 2 && (← scope.reason) == some expected && (← released.get) == 1)
    s!"outer unregistration must release once as {repr expected}"
  body.close.block
  check ((← scope.reason) == some expected && (← released.get) == 1) "close changed outer delivery cleanup"

private def closeIdleStream : Async Unit := do
  let scope ← Scope.new (← CancellationContext.new)
  let released ← IO.mkRef 0
  let stream ← Http.Body.mkStream
  let raw := { Http.Body.Any.ofBody stream with close := do
    released.modify (· + 1)
    stream.close }
  let body ← ScopedBody.new scope (← ScopedBody.own scope raw) 1024
  let run : Async Unit := do
    let receiver ← (Selectable.one #[.case body.recvSelector pure]).asTask
    check (← Selectable.one #[.case stream.interestSelector pure]) "stream closed before registration"
    body.close
    check (← await receiver).isNone "explicit close did not deliver EOF"
    check ((← scope.reason) == some .completed) "idle stream did not complete after unregistration"
    check ((← released.get) == 1) "idle stream must release exactly once"
  let task ← run.asTask
  Selectable.one #[
    .case (taskSelector task) pure,
    .case (← Selector.sleep 3000) (fun _ => throw <| IO.userError "timed out closing an idle stream")]

private def fileRelease : IO Unit := IO.FS.withTempFile fun handle path => do
  handle.write "x".toUTF8
  handle.flush
  for shutdown in [false, true] do
    let .ok (fd, _, _) ← ProcessGuard.Posix.openBoundedRegularInputPathFollowAllowEmpty path.toString 1
      | throw <| IO.userError "cannot open file body"
    let body ← (FileBody.create fd 0 1).block
    if shutdown then
      let scope ← Scope.new (← CancellationContext.new)
      discard <| (ScopedBody.own scope body).block
      scope.close .shutdown
      scope.wait.block
    else
      body.close.block
    check (!(← ProcessGuard.Posix.statDescriptor fd).isOk) "unread file remained open after cleanup"

private def producing : IO Unit := do
  let scope ← Scope.new (← CancellationContext.new)
  let started ← IO.Promise.new
  let finished ← IO.Promise.new
  let advanced ← IO.mkRef false
  let body ← (ScopedBody.produce scope (fun emit => do
    started.resolve ()
    try
      emit "abcdefghij".toUTF8
      advanced.set true
    finally finished.resolve ()) 3).block
  (await started : Async Unit).block
  check (!(← advanced.get)) "producer advanced before receiving its output"
  let mut bytes := ByteArray.empty
  for expected in ["abc", "def", "ghi", "j"] do
    let some chunk ← body.recv.block | throw <| IO.userError "producer lost output"
    check (chunk.data == expected.toUTF8) "producer did not preserve bounded chunk order"
    bytes := bytes ++ chunk.data
    if expected != "j" then check (!(← advanced.get)) "producer ignored response backpressure"
  check (bytes.size == 10) "producer changed response size"
  check (← body.recv.block).isNone "producer did not finish"
  (await finished : Async Unit).block
  check (← advanced.get) "producer never completed"
  body.close.block
  scope.close

  let scope ← Scope.new (← CancellationContext.new)
  let body ← (ScopedBody.produce scope fun emit => do
    emit "prefix".toUTF8
    throw <| IO.userError "deferred failure").block
  let some chunk ← body.recv.block | throw <| IO.userError "failed producer lost prefix"
  check (chunk.data == "prefix".toUTF8) "failed producer changed prefix"
  let failed ← try discard <| body.recv.block; pure false catch _ => pure true
  check failed "late producer failure was reported as successful EOF"
  scope.close

  for blockedSend in [true, false] do
    let scope ← Scope.new (← CancellationContext.new)
    let started ← IO.Promise.new
    let finished ← IO.Promise.new
    let body ← (ScopedBody.produce scope fun emit => do
      try
        started.resolve ()
        if blockedSend then emit "pending".toUTF8
        else ContextAsync.awaitCancellation
      finally finished.resolve ()).block
    (await started : Async Unit).block
    body.close.block
    (await finished : Async Unit).block
    scope.close

private def exchange (handler : NativeHandler) (raw : String) (config : Http.Config := {}) : IO String := do
  let (client, server) ← Http.Internal.Mock.new
  let context ← CancellationContext.new
  (client.send raw.toUTF8).block
  ((Http.Server.serveConnection server handler config).runIn context).block
  return String.fromUTF8! (← client.recv?.block).get!

private def failureLimits : IO Unit := do
  let challenge := "Basic realm=\"" ++ String.ofList (List.replicate 1025 'x') ++ "\""
  check (challenge.utf8ByteSize == 1039) "unexpected challenge size"
  let raw := "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n"
  let handler : NativeHandler := {
    options := { security := { origin := "https://example.com" } }
    requests := ← RequestGroup.new
    handler := .buffered fun _ _ _ => pure (.error (.unauthenticated challenge)) }
  let allowed ← exchange handler raw
  check (allowed.startsWith "HTTP/1.1 401 " && allowed.contains challenge) allowed
  let bounded := { handler with options.limits.headerBytes := 256 }
  let limited ← exchange bounded raw
  check (limited.startsWith "HTTP/1.1 500 " && !limited.toLower.contains "www-authenticate") limited
  let short ← exchange { bounded with
    handler := .buffered fun _ _ _ => pure (.error (.unauthenticated "Bearer")) } raw
  check (short.startsWith "HTTP/1.1 401 " && short.toLower.contains "www-authenticate: bearer") short
  let tiny ← exchange { handler with options.limits.responseBytes := 1 } raw
  check (tiny.startsWith "HTTP/1.1 500 " && tiny.endsWith "\r\n\r\n") tiny

private def bufferedUpload (tail : String) (status : Nat) : IO Unit := do
  let calls ← IO.mkRef 0
  let authentications ← IO.mkRef 0
  let started ← IO.mkRef (none : Option Scope)
  let handler : NativeHandler := {
    options := {
      security := { origin := "https://example.com" }
      limits := { requestBytes := 3, timeoutMs := 3000 }
      onScope := fun scope => started.set (some scope)
      authenticate := fun _ _ => do
        authentications.modify (· + 1)
        return .ok {} }
    requests := ← RequestGroup.new
    handler := .buffered fun _ _ request => do
      calls.modify (· + 1)
      return .ok (.full { body := request.body }) }
  let raw := "POST / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n" ++
    "Transfer-Encoding: chunked\r\n\r\n2\r\nab\r\n" ++ tail
  let response ← exchange handler raw { maxBodySize := 3, maxChunkSize := 3, lingeringTimeout := 100 }
  check (response.startsWith s!"HTTP/1.1 {status} ") response
  let some scope ← started.get | throw <| IO.userError "request did not reach the body reader"
  scope.wait.block
  let expected := if status == 200 then 1 else 0
  check ((← calls.get) == expected) s!"{status} unexpected handler calls"
  check ((← authentications.get) == expected) s!"{status} unexpected authentications"
  if status == 200 then check (response.endsWith "\r\n\r\nabc") "incomplete buffered request"

private def countedStream (closes : IO.Ref Nat) : IO Http.Body.Any := do
  let full ← (Http.Body.Full.ofString "secret").block
  return { Http.Body.Any.ofBody full with close := do
    closes.modify (· + 1)
    full.close }

private def failedHeadDrain : IO Unit := do
  let closes ← IO.mkRef 0
  let stream ← countedStream closes
  let handler : NativeHandler := {
    options := { security := { origin := "https://example.com" } }
    requests := ← RequestGroup.new
    handler := .streaming fun _ _ _ => pure (.ok { stream := some stream }) }
  let body ← Http.Body.mkStream.block
  (body.closeWithError (IO.userError "failed upload")).block
  let request := Http.Request.new.method .head |>.uri! "/" |>.body body
  let response ← (Http.Server.Handler.onRequest handler request).run.block
  check (response.line.status == .internalServerError) "HEAD drain should fail"
  check ((← closes.get) == 1) "failed HEAD drain did not close stream immediately"
  (handler.requests.close .shutdown).block
  check ((← closes.get) == 1) "shutdown closed the stream twice"

private def oversizedStream : IO Unit := do
  let calls ← IO.mkRef 0
  let handler : NativeHandler := {
    options := {
      security := { origin := "https://example.com" }
      limits := { requestBytes := 3 }
      authenticate := fun _ _ => do
        calls.modify (· + 1)
        return .ok {} }
    requests := ← RequestGroup.new
    handler := .streaming fun _ _ _ => do
      calls.modify (· + 1)
      return .ok (.full {}) }
  for header in [true, false] do
    let body ← Http.Body.mkStream.block
    let request := Http.Request.new.method .post |>.uri! "/"
    let request ← if header then pure (request.header! "content-length" "4") else do
      (body.setKnownSize (some (.fixed 4))).block
      pure request
    let response ← (Http.Server.Handler.onRequest handler (request.body body)).run.block
    check (response.line.status == .payloadTooLarge) "expected 413 before receiving any data"
    check ((← calls.get) == 0) "oversized stream reached authentication or the handler"
    check (← body.isClosed.block) "oversized stream was not closed"

private def suppressedUpload : IO Unit := do
  let handler : NativeHandler := {
    options := { security := { origin := "https://example.com" }, limits := { requestBytes := 3 } }
    requests := ← RequestGroup.new
    handler := .streaming fun _ _ request =>
      pure (.ok { response := { status := 205 }, stream := some request.body }) }
  let body ← Http.Body.mkStream.block
  let request := Http.Request.new.method .post |>.uri! "/" |>.body body
  let task ← (Http.Server.Handler.onRequest handler request).run.asTask
  for chunk in ["ab", "cd"] do
    (body.send (Http.Chunk.ofByteArray chunk.toUTF8)).block
  body.close.block
  let response ← IO.ofExcept task.get
  check (response.line.status.toCode == 413) "suppressed response closed the upload before draining it"

private def bodyless (status : Nat) (streaming : Bool) : IO Unit := do
  let closes ← IO.mkRef 0
  let stream ← countedStream closes
  let reply := Except.ok { response := { status }, stream := some stream : Reply }
  let handler : NativeHandler := {
    options := { security := { origin := "https://example.com" } }
    requests := ← RequestGroup.new
    handler := if streaming then .streaming fun _ _ _ => pure reply else .buffered fun _ _ _ => pure reply }
  let raw := "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n"
  let response ← exchange handler raw
  check (response.startsWith s!"HTTP/1.1 {if status < 200 then 500 else status} ") response
  if status ≥ 200 then
    let [_, ""] := response.splitOn "\r\n\r\n" | throw <| IO.userError response
  check ((← closes.get) == 1) s!"{status} stream should close exactly once"

def main : IO Unit := do
  for operation in ["close", "recv", "tryRecv", "selector", "error"] do
    for (reason, expected) in [
        (CancellationReason.custom "peer-disconnected", CloseReason.disconnected),
        (.shutdown, .shutdown), (.deadline, .timeout), (.cancel, .cancelled)] do
      exercise (some reason) expected operation
    exercise none (if operation == "error" then .failed else .completed) operation
  for stage in ["poll", "register", "deliver", "unregister"] do selectorFailure stage
  closeIdleStream.block
  let chunk := some (Http.Chunk.ofByteArray "x".toUTF8)
  registeredDelivery chunk false (fun _ => pure ()) (expectOpen := true)
  for failUnregister in [true, false] do
    for reuseSelector in [false, true] do
      for loseOuter in [false, true] do nestedSelectors failUnregister reuseSelector loseOuter
    registeredDelivery chunk failUnregister ScopedBody.close
    registeredDelivery chunk failUnregister fun body => do
      let some none ← body.tryRecv | throw <| IO.userError "tryRecv did not return EOF after the chunk"
      pure ()
    registeredDelivery none failUnregister (fun _ => pure ())
    registeredDelivery none failUnregister ScopedBody.close
    registeredDelivery none failUnregister fun body => do
      let some none ← body.tryRecv | throw <| IO.userError "tryRecv did not repeat EOF"
      check (← body.recv).isNone "recv did not repeat EOF"
      body.close
  registeredDelivery none false fun body => do
    let inner := body.recvSelector
    let chunk ← Selectable.one #[.case inner pure]
    check chunk.isNone "nested selection did not repeat EOF"
    check (!(← body.scope.isClosed)) "nested selection completed the outer EOF"
    inner.unregisterFn
    check (!(← body.scope.isClosed)) "duplicate unregistration completed the outer EOF"
    body.recvSelector.unregisterFn
    check (!(← body.scope.isClosed)) "skipped registration completed the outer EOF"
  failureLimits
  fileRelease
  producing
  bufferedUpload "1\r\nc\r\n0\r\n\r\n" 200
  bufferedUpload "2\r\ncd\r\n0\r\n\r\n" 413
  bufferedUpload "z\r\n" 400
  bufferedUpload "" 408
  failedHeadDrain
  oversizedStream
  suppressedUpload
  for status in [103, 204, 205, 304] do
    for streaming in [false, true] do bodyless status streaming
