import Workspace.Client

namespace Web.Examples.Workspace.ClientTest

private def equal [BEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual == expected do throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def equalResult [BEq α] [Repr α] (label : String) (actual expected : Except String α) : IO Unit :=
  match actual, expected with
  | .ok actual, .ok expected => equal label actual expected
  | .error actual, .error expected => equal label actual expected
  | _, _ => throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def response (status : Nat) (headers : HttpLean.Headers) (body : ByteArray) : Http.Response :=
  { status, headers, body }

def run : IO Unit := do
  let get := loadRequest
  let post := saveRequest "{}"
  equal "load uses empty GET" (get.method, get.body.size) ("GET", 0)
  equal "save uses JSON POST" (post.method, (post.headers.get? "content-type")) ("POST", some "application/json; charset=utf-8")
  equal "save bytes preserved" post.body.data "{}".toUTF8.data
  equal "application owns endpoint" get.url "/api/workspace"
  equal "application owns timeout" client.timeoutMs 15000
  equal "mutations are not retried" client.retry .never
  let .ok body := encodeWorkspace seed | throw <| IO.userError "Could not encode fixture"
  equalResult "successful response" (responseWorkspace (response 200 #[("Content-Type", "application/json")] body.toUTF8)) (.ok seed)
  equalResult "conflicts preserve server message"
    (responseWorkspace (response 409 #[("Content-Type", "application/json")] "{\"error\":\"conflict: refresh first\"}".toUTF8)) (.error "conflict: refresh first")
  equalResult "invalid error JSON has a stable message"
    (responseWorkspace (response 500 #[("Content-Type", "application/json")] "{".toUTF8)) (.error "The workspace could not be saved. Try again.")
  equalResult "unexpected media type is rejected"
    (responseWorkspace (response 200 #[("Content-Type", "text/html")] body.toUTF8)) (.error "The workspace server returned an unexpected response.")
  equalResult "invalid UTF-8 is rejected"
    (responseWorkspace (response 200 #[("Content-Type", "application/json")] ⟨#[255]⟩)) (.error "The workspace response must be UTF-8.")
  equal "timeout message is application owned" (transportMessage .timeout) "The request timed out. Refresh and try again."
  let some loaded := loadWorkspace.run (effects := effects) 1 (fun _ => .ok (response 200 #[("Content-Type", "application/json")] body.toUTF8))
    | throw <| IO.userError "Load task did not finish"
  equalResult "load decodes response in Lean task" loaded (.ok seed)
  let some failed := loadWorkspace.run (effects := effects) 1 (fun _ => .error .timeout)
    | throw <| IO.userError "Failed load task did not finish"
  equalResult "transport error is mapped in Lean task" failed (.error "The request timed out. Refresh and try again.")

end Web.Examples.Workspace.ClientTest

def main : IO Unit := Web.Examples.Workspace.ClientTest.run
