import Workspace.Provider

namespace Web.Examples.Workspace.ProviderTest

private def equal [BEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual == expected do throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def equalResult [BEq α] [Repr α] (label : String) (actual expected : Except String α) : IO Unit :=
  match actual, expected with
  | .ok actual, .ok expected => equal label actual expected
  | .error actual, .error expected => equal label actual expected
  | _, _ => throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

def run : IO Unit := do
  let get := remoteOperation .load
  let post := remoteOperation (.save "{}")
  equal "load uses empty GET" (get.request.method, get.request.body.size) ("GET", 0)
  equal "save uses JSON POST" (post.request.method, post.request.contentType) ("POST", "application/json; charset=utf-8")
  equal "save bytes preserved" post.request.body.data "{}".toUTF8.data
  equal "application owns endpoint" get.request.target "/api/workspace"
  equal "application owns timeout" get.timeoutMs 15000
  equal "mutations are not retried" post.retry .never
  let .ok body := encodeWorkspace seed | throw <| IO.userError "Could not encode fixture"
  equalResult "successful response" (responseWorkspace ⟨200, "application/json", body.toUTF8⟩) (.ok seed)
  equalResult "conflicts preserve server message"
    (responseWorkspace ⟨409, "application/json", "{\"error\":\"conflict: refresh first\"}".toUTF8⟩) (.error "conflict: refresh first")
  equalResult "invalid error JSON has a stable message"
    (responseWorkspace ⟨500, "application/json", "{".toUTF8⟩) (.error "The workspace could not be saved. Try again.")
  equalResult "unexpected media type is rejected"
    (responseWorkspace ⟨200, "text/html", body.toUTF8⟩) (.error "The workspace server returned an unexpected response.")
  equalResult "invalid UTF-8 is rejected"
    (responseWorkspace ⟨200, "application/json", ⟨#[255]⟩⟩) (.error "The workspace response must be UTF-8.")
  equal "timeout message is application owned" (transportMessage .timeout) "The request timed out. Refresh and try again."
  equalResult "operation encoding uses shared provider" (provider.encode .load) (Remote.provider.encode get)
  equalResult (α := String) "timeout payload uses shared decoding" (provider.failure .load "[\"timeout\"]")
    (.ok "The request timed out. Refresh and try again.")

end Web.Examples.Workspace.ProviderTest

def main : IO Unit := Web.Examples.Workspace.ProviderTest.run
