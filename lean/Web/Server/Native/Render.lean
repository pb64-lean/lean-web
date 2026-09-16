import Server.Native.Handler
import Server.Native.DocumentStream
import Render.Page

namespace Web.Server.Native

open Std Async

structure DocumentOptions where
  render : Web.Render.Options := {}
  chunkBytes : Nat := 8192
  streaming : DocumentStream.Options := {}

def Reply.document (scope : Scope) (page : Web.Render.Document.Stream ContextAsync effects)
    (response : Web.Server.Response := {}) (options : DocumentOptions := {}) :
    Async (Except Failure Reply) := do
  if options.chunkBytes == 0 || !options.streaming.valid || !response.body.isEmpty then return .error .configuration
  let page := match page.body with
    | .sequence _ => page
    | _ => {page with bodyAttributes := [
        Html.Attribute.text ⟨none, "data-web-stream"⟩ (some "1"),
        Html.Attribute.text ⟨none, "data-web-stream-boundaries"⟩ (some (toString options.streaming.maxBoundaries)),
        Html.Attribute.text ⟨none, "data-web-stream-chunk-bytes"⟩ (some (toString options.streaming.maxChunkBytes))] ++ page.bodyAttributes}
  let .ok prepared := page.prepare options.render | return .error .response
  let headers := ("content-type", "text/html; charset=utf-8") ::
    response.headers.filter (fun (name, _) => name.toLower != "content-type")
  let response := { response with headers }
  let stream ← ScopedBody.produce scope (fun emit => do
    match page.body with
    | .sequence _ =>
        let result ← prepared.writeTo (fun part => emit part.toUTF8)
        match result with
        | .ok () => pure ()
        | .error diagnostic => throw <| IO.userError ("WEB_RENDER_" ++ diagnostic.code)
    | _ => DocumentStream.write scope prepared (fun part => emit part.toUTF8) options.streaming) options.chunkBytes
  return .ok { response, stream := some stream }

end Web.Server.Native
