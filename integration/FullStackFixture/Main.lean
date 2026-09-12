import FullStackFixture.Program
import Server.Native.Server
import Server.Native.Endpoint
import Server.Native.Site
import Codec.Serialize

open Web Std Async Server Server.Native
open Web.Integration.FullStackFixture

private structure Counts where
  opened : Nat := 0
  closed : Nat := 0
  writes : Nat := 0
  waiting : Nat := 0
  memo : List (String × Nat × Nat) := []

private def numbers (fields : List (String × Nat)) : IO String :=
  match Codec.serialize (.object (fields.map fun (name, value) => (name, .number (toString value)))) with
  | .ok text => pure text
  | .error _ => throw (IO.userError "Cannot format fixture numbers")

private def metrics (state : Counts) : IO String := numbers [
  ("opened", state.opened), ("closed", state.closed),
  ("writes", state.writes), ("waiting", state.waiting)]

private def renderDocument (count : Nat) (entry : String) (css : List String) : Except String String := do
  let body ← renderBody count
  let styles := String.join (css.map fun path => "<link rel=\"stylesheet\" href=\"/" ++ Render.escapeAttribute path ++ "\">")
  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Native full stack</title>" ++ styles ++
    "<script type=\"module\" src=\"/" ++ Render.escapeAttribute entry ++ "\"></script></head><body>" ++ body ++ "</body></html>"

private def handler (counts : Mutex Counts) (site : Site) (entry : String) (css : List String) : Handler :=
  fun scope authority request => do
    let target := request.target.print
    if let some response := site.assetResponse request then return .ok (.full response)
    if target == "/__fixture/metrics" then return .ok (.full {
      headers := [("content-type", "application/json")], body := (← metrics (← counts.atomically get)).toUTF8 })
    if target == endpoint.path then
      let key := ((request.headers.single "idempotency-key").toOption.join).getD ""
      return ← Server.Native.endpoint endpoint (fun scope authority value => do
        if value.val == 777 then
          counts.atomically (modify fun state => { state with waiting := state.waiting + 1 })
          await (← scope.context.done)
          scope.check
        if value.val == 999 then return .error (422, "declared-rejection")
        let subject := (authority.session.map (·.subject)).getD ""
        let memoKey := subject ++ ":" ++ key
        counts.atomically do
          let state ← get
          match state.memo.find? (fun value => value.1 == memoKey) with
          | some (_, before, result) =>
            if before == value.val then return .ok result
            else return .error (422, "idempotency-conflict")
          | none =>
            let result := value.val + 1
            set { state with writes := state.writes + 1, memo := (memoKey, value.val, result) :: state.memo }
            return .ok result) scope authority request
    if request.method == "GET" || request.method == "HEAD" then
      if let some count := pageCount target then
        match renderDocument count entry css with
        | .ok html => return .ok (.full { headers := [("content-type", "text/html; charset=utf-8")], body := html.toUTF8 })
        | .error _ => return .error .internal
    return .ok (.full { status := 404, body := "Not found".toUTF8 })

def main (arguments : List String) : IO Unit := do
  let [client, privateFile] := arguments | throw (IO.userError "Expected client artifact and private token file")
  let client := (← IO.getEnv "LEAN_WEB_SERVER_ARTIFACT").getD client
  let secret := (← IO.FS.readFile privateFile).trimAscii.toString
  let limits : Limits := { requestBytes := 4096, responseBytes := 2097152, timeoutMs := 10000 }
  let site ← Site.load ⟨client⟩ { limits }
  let some entry := site.entry | throw (IO.userError "Expected client entry")
  let counts ← Mutex.new ({} : Counts)
  let options : Options := {
    limits, security := ⟨"http://127.0.0.1", true⟩
    authenticate := fun _ request => pure (.ok {
      credential := .header
      session := if (request.headers.single "authorization").toOption.join == some ("Bearer " ++ secret) then
        some { subject := "fixture-user", permissions := ["increment"] } else none })
    onScope := fun scope => do
      counts.atomically (modify fun state => { state with opened := state.opened + 1 })
      let _ ← scope.acquire (counts.atomically (modify fun state => { state with closed := state.closed + 1 }))
      pure () }
  let server ← (serve (.v4 ⟨.ofParts 127 0 0 1, 0⟩) (handler counts site entry site.css) options).block
  let output ← IO.getStdout
  output.putStrLn (← numbers [("port", server.address.port.toNat)])
  output.flush
  let _ ← (← IO.getStdin).getLine
  server.stopAndWait.block
  output.putStrLn (← metrics (← counts.atomically get))
  output.flush
