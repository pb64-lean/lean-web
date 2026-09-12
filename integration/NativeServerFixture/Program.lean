import Server.Native.Server
import Server.Native.Endpoint
import Server.Native.Static
import Lean.Data.Json.FromToJson.Basic

namespace Web.Integration.NativeServerFixture

open Std Async Server Server.Native

structure Counts where
  started : List String := []
  closed : List String := []
  reasons : List (String × String) := []
  errors : Nat := 0
  failures : Nat := 0
  openedScopes : Nat := 0
  closedScopes : Nat := 0

private def json (state : Counts) : String := Lean.Json.compress <| Lean.Json.mkObj [
  ("started", Lean.toJson state.started), ("closed", Lean.toJson state.closed),
  ("reasons", Lean.toJson state.reasons),
  ("cleanupErrors", Lean.toJson state.errors), ("failures", Lean.toJson state.failures),
  ("openedScopes", Lean.toJson state.openedScopes), ("closedScopes", Lean.toJson state.closedScopes)]

private def description (path : String) : Remote.Endpoint (Nat × String) Nat String := {
  path
  method := if path == "/api/get" then .get else .post
  request := ⟨"native-input", 1, Codec.pair Codec.nat Codec.string⟩
  response := ⟨"native-output", 1, Codec.nat⟩
  error := ⟨"native-error", 1, Codec.string⟩
  authentication := .required "write"
  timeoutMs := if path == "/api/timeout" then 60 else 800
  retry := if path == "/api/keyed" then .keyed 2 else .never
  requestLimits := { maxBytes := 512 }
  responseLimits := { maxBytes := 512 } }

private def authenticate : Authenticate := fun _ request => do
  let bearer := (request.headers.single "authorization").toOption.join
  let cookie := (request.headers.single "cookie").toOption.join
  let subject := if bearer == some "Bearer alice" || cookie == some "sid=alice" then some "alice"
    else if bearer == some "Bearer bob" then some "bob" else none
  return .ok {
    credential := if cookie.isSome then .cookie else if bearer.isSome then .header else .none
    session := subject.map fun subject => {
      subject, permissions := if subject == "alice" then ["write"] else [], csrfToken := some "token" } }

private def full (text : String) (status : Nat := 200) : Except Failure Reply :=
  .ok (.full { status, headers := [("content-type", "text/plain; charset=utf-8")], body := text.toUTF8 })

private def handler (counts : Mutex Counts) (files : PublicFiles) : Handler := fun scope authority request => do
  let path := ({ request.target with query := [] } : Route.Target).print
  if path == "/metrics" then return full (json (← counts.atomically get))
  counts.atomically (modify fun state => { state with started := state.started ++ [path] })
  let _ ← scope.acquire do
    let reason := match ← scope.reason with
      | some .completed => "completed"
      | some .cancelled => "cancelled"
      | some .timeout => "timeout"
      | some .disconnected => "disconnected"
      | some .shutdown => "shutdown"
      | some .failed => "failed"
      | none => "open"
    counts.atomically (modify fun state => {
      state with closed := state.closed ++ [path]
                 reasons := if path == "/disconnect" || path == "/stream-disconnect"
                   then state.reasons ++ [(path, reason)] else state.reasons })
  if let some response := files.respond request then return .ok (.full response)
  if path == "/who" then
    sleep 20
    scope.check
    return full ((authority.session.map (·.subject)).getD "anonymous")
  if path == "/cookies" then
    return .ok (.full {
      headers := [("set-cookie", "a=1; HttpOnly"), ("set-cookie", "b=2; HttpOnly")]
      body := "cookies".toUTF8 })
  if path == "/cache" then
    return .ok (.full { headers := [("cache-control", "public, max-age=60")], body := "cache".toUTF8 })
  if path == "/failure" then throw <| IO.userError "private application failure"
  if path == "/cleanup-failure" then
    let _ ← scope.acquire (throw <| IO.userError "private cleanup failure")
    return full "cleaned"
  if path == "/invalid-stream" || path == "/late-stream" then
    if path == "/late-stream" then sleep 1000
    let stream ← Http.Body.mkStream
    let body : Http.Body.Any := { Http.Body.Any.ofBody stream with close := do
      counts.atomically (modify fun state => { state with closed := state.closed ++ [path ++ "-body"] })
      stream.close }
    return .ok {
      response := { headers := if path == "/invalid-stream" then [("content-length", "1")] else [] }
      stream := some body }
  if path == "/too-large" then return full (String.ofList (List.replicate 4096 'x'))
  if path == "/header-count" then
    return .ok (.full { headers := (List.range 64).map fun n => ("x-" ++ toString n, "value"), body := "count".toUTF8 })
  if path == "/header-bytes" then
    return .ok (.full { headers := [("x-budget", String.ofList (List.replicate 4084 'x'))], body := "bytes".toUTF8 })
  if path == "/slow" || path == "/disconnect" || path == "/shutdown" then
    await (← scope.context.done)
    scope.check
    return full "unreachable"
  if path == "/stream" || path == "/stream-disconnect" || path == "/stream-shutdown" || path == "/stream-limit" then
    let stream ← Http.Body.mkStream
    background do
      try
        stream.send (Http.Chunk.ofByteArray "first\n".toUTF8)
        if path == "/stream-disconnect" || path == "/stream-shutdown" then await (← scope.context.done)
        else if path == "/stream-limit" then stream.send (Http.Chunk.ofByteArray (ByteArray.mk (Array.replicate 4096 120)))
        else
          sleep 40
          scope.check
          stream.send (Http.Chunk.ofByteArray "last\n".toUTF8)
      catch _ => pure ()
      finally stream.close
    return .ok { response := { headers := [("content-type", "text/plain")] }, stream := some (Http.Body.Any.ofBody stream) }
  if path.startsWith "/api/" then
    endpoint (description path) (fun scope _ (count, note) => do
      if path == "/api/timeout" then
        await (← scope.context.done)
        scope.check
      if note == "reject" then return .error (422, "declared error")
      return .ok (count + 1)) scope authority request
  else return full "Not found" 404

private def encodeInput (version : Nat := 1) (note : String := "hello 🦀") : String :=
  (({ (description "/api/add").request with version }).encode (5, note)).toOption.getD "invalid"

def run (publicDirectory : System.FilePath) : IO Unit := do
  let counts ← Mutex.new ({} : Counts)
  let limits : Limits := { requestBytes := 2048, responseBytes := 2048, timeoutMs := 800, headerBytes := 4096 }
  let files ← PublicFiles.load publicDirectory [⟨"/public.txt", "public.txt", "text/plain"⟩] limits
  let options : Options := {
    limits
    security := ⟨"https://app.example", true⟩
    maxConnections := 16
    readAheadChunks := 8
    headerTimeoutMs := 200
    authenticate
    onScope := fun scope => do
      counts.atomically (modify fun state => { state with openedScopes := state.openedScopes + 1 })
      let _ ← scope.acquire (counts.atomically (modify fun state => { state with closedScopes := state.closedScopes + 1 }))
      pure ()
    onCleanupError := fun errors => counts.atomically (modify fun state => { state with errors := state.errors + errors.size })
    onFailure := fun _ => counts.atomically (modify fun state => { state with failures := state.failures + 1 }) }
  let server ← (serve (.v4 ⟨.ofParts 127 0 0 1, 0⟩) (handler counts files) options).block
  let out ← IO.getStdout
  out.putStrLn <| Lean.Json.compress <| Lean.Json.mkObj [
    ("port", Lean.toJson server.address.port.toNat), ("payload", Lean.toJson (encodeInput)),
    ("versionPayload", Lean.toJson (encodeInput 2)), ("errorPayload", Lean.toJson (encodeInput 1 "reject")),
    ("getTarget", Lean.toJson ((((description "/api/get").prepare (5, "hello 🦀")).toOption.map (·.request.target)).getD "invalid"))]
  out.flush
  let input ← IO.getStdin
  let _ ← input.getLine
  server.stopAndWait.block
  out.putStrLn (json (← counts.atomically get))
  out.flush

end Web.Integration.NativeServerFixture
