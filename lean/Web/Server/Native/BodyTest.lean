import Server.Native.Body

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

def main : IO Unit := do
  for operation in ["close", "recv", "tryRecv", "selector", "error"] do
    for (reason, expected) in [
        (CancellationReason.custom "peer-disconnected", CloseReason.disconnected),
        (.shutdown, .shutdown), (.deadline, .timeout), (.cancel, .cancelled)] do
      exercise (some reason) expected operation
    exercise none (if operation == "error" then .failed else .completed) operation
  producing
