import Server.Native.WebSocket

open Std Async Web.Server Web.Server.Native

private structure Counts where
  scopes : Nat := 0
  closed : Nat := 0
  disconnected : Nat := 0
  policies : Nat := 0
  sessions : Nat := 0
  finished : Nat := 0
  failures : Nat := 0
  websocketFailures : Nat := 0

private def status (counts : Mutex Counts) : IO String := counts.atomically do
  let value ← get
  return "{\"scopes\":" ++ toString value.scopes ++ ",\"closed\":" ++ toString value.closed ++
    ",\"disconnected\":" ++ toString value.disconnected ++
    ",\"policies\":" ++ toString value.policies ++
    ",\"sessions\":" ++ toString value.sessions ++ ",\"finished\":" ++ toString value.finished ++
    ",\"failures\":" ++ toString value.failures ++ ",\"websocketFailures\":" ++ toString value.websocketFailures ++ "}"

def main (arguments : List String) : IO Unit := do
  let [port] := arguments | throw <| IO.userError "Expected port"
  let some port := port.toNat? | throw <| IO.userError "Expected port"
  let counts ← Mutex.new ({} : Counts)
  let origin := "http://127.0.0.1:" ++ toString port
  let options : Options := {
    security := ⟨origin, true⟩
    onFailure := fun error => do
      counts.atomically (modify fun value => {value with failures := value.failures + 1})
      IO.eprintln (toString error)
    onScope := fun scope => do
      counts.atomically (modify fun value => {value with scopes := value.scopes + 1})
      let _ ← scope.acquire do
        let disconnected := (← scope.reason) == some .disconnected
        counts.atomically (modify fun value => {value with
          closed := value.closed + 1
          disconnected := value.disconnected + if disconnected then 1 else 0})
      pure ()
    authenticate := fun scope request => do
      if request.rawTarget == "/cancel" then scope.close .cancelled
      if request.rawTarget == "/private" then
        unless request.headers.values "cookie" == ["session=fixture"] do return .error (.unauthenticated "Session")
        return .ok {session := some ⟨"fixture", ["echo"], none⟩, credential := .cookie}
      return .ok {}
  }
  let handler : Handler := fun _ _ request => do
    if request.rawTarget == "/stats" then
      return .ok (.full {headers := [("content-type", "application/json")], body := (← status counts).toUTF8})
    return .ok (.full {
      headers := [("content-type", "text/html")]
      body := "<!doctype html><title>Native WebSocket</title>".toUTF8})
  let policy : WebSocket.Policy := fun _ _ request => do
    counts.atomically (modify fun value => {value with policies := value.policies + 1})
    if request.target == "/policy-error" then throw <| IO.userError "WebSocket policy failure"
    if request.target == "/missing-allow" then return .reject {status := 405}
    if request.target == "/slow" then
      Std.Async.sleep 2000
    if ["/ws", "/private", "/slow", "/application-error", "/wait"].contains request.target then return .accept {}
    return .reject {status := 404}
  let stopping ← IO.Promise.new
  let application : WebSocket.Application := fun scope _ session => do
    counts.atomically (modify fun value => {value with sessions := value.sessions + 1})
    try
      if session.request.target == "/application-error" then throw <| IO.userError "WebSocket application failure"
      if session.request.target == "/wait" then
        let _ ← scope.acquire do
          (await stopping : Async Unit).block
          IO.sleep 100
        discard <| Ws.Connection.sendText session.connection "waiting"
        await (← scope.context.done)
        unless (← scope.reason) == some .disconnected do throw <| IO.userError "Expected peer disconnect"
        return ()
      let mut running := true
      while running do
        match ← Ws.Connection.receive session.connection with
        | .ok (some (.message message)) =>
          if let .error _ ← Ws.Connection.send session.connection message then running := false
        | .ok (some (.ping _)) | .ok (some (.pong _)) => pure ()
        | _ => running := false
    finally counts.atomically (modify fun value => {value with finished := value.finished + 1})
  let server ← (serve (.v4 ⟨Net.IPv4Addr.ofParts 127 0 0 1, port.toUInt16⟩) handler options
    (WebSocket.upgrade policy application {websocket := {
      onError := fun _ => counts.atomically (modify fun value => {value with websocketFailures := value.websocketFailures + 1})
      openingTimeoutMs := 1000
      openingWriteTimeoutMs := 1000
      retirementTimeoutMs := 200
      connection := {closeTimeoutMs := 1000, retireTimeoutMs := 200}}})).block
  try
    let output ← IO.getStdout
    output.putStrLn ("{\"port\":" ++ toString server.address.port.toNat ++ "}")
    output.flush
    discard <| (← IO.getStdin).getLine
  finally
    stopping.resolve ()
    server.stopAndWait.block
  unless (← server.activeConnections) == 0 do throw <| IO.userError "Connections remain after shutdown"
  let output ← IO.getStdout
  output.putStrLn (← status counts)
  output.flush
