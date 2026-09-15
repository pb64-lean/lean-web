import Server.Native.Handler
import Render.Page

namespace Web.Server.Native

open Std Async

structure DocumentOptions where
  render : Web.Render.Options := {}
  chunkBytes : Nat := 8192

def Reply.document (scope : Scope) (page : Web.Render.Document.Stream ContextAsync)
    (response : Web.Server.Response := {}) (options : DocumentOptions := {}) :
    Async (Except Failure Reply) := do
  if options.chunkBytes == 0 || !response.body.isEmpty then return .error .configuration
  let .ok prepared := page.prepare options.render | return .error .response
  let headers := ("content-type", "text/html; charset=utf-8") ::
    response.headers.filter (fun (name, _) => name.toLower != "content-type")
  let response := { response with headers }
  let stream ← ScopedBody.produce scope (fun emit => do
    let result ← prepared.writeTo (fun part => emit part.toUTF8)
    match result with
    | .ok () => pure ()
    | .error diagnostic => throw <| IO.userError ("WEB_RENDER_" ++ diagnostic.code)) options.chunkBytes
  return .ok { response, stream := some stream }

end Web.Server.Native
