import RenderFixture.Program
import Render.Hydration
import Server.Native.Render
import Server.Native.Server
import Server.Native.Site

open Std Async Web Web.Server Web.Server.Native

private def settings : Render.Hydration.Settings Nat Web.Integration.RenderFixture.Model Nat := {
  identity := Web.Integration.RenderFixture.identity
  propsCodec := Codec.natString
  snapshotCodec := Codec.natString
  restore := fun _ count => .ok { count } }

private def shell : Render.Document.BodyItem := .html <|
  .element ⟨.html, "header"⟩ [.text ⟨none, "id"⟩ (some "shell")] [] [] [
    .element ⟨.html, "h1"⟩ [] [] [] [.text "The shell arrived before the data"],
    .element ⟨.html, "p"⟩ [] [] [] [.text (String.ofList (List.replicate 2048 'x'))]]

private def textReply (text : String) (status : Nat := 200) : Except Failure Reply :=
  .ok (.full {
    status
    headers := [("content-type", "text/plain; charset=utf-8")]
    body := text.toUTF8 })

private def handler (site : Site) (ready : IO.Promise Unit) (counts : IO.Ref (Nat × Nat)) : Handler :=
    fun scope _ request => do
  let path := ({ request.target with query := [] } : Route.Target).print
  if path == "/release" then
    ready.resolve ()
    return textReply "released"
  if path == "/metrics" then
    let (started, finished) ← counts.get
    return textReply (toString started ++ "," ++ toString finished)
  if path == "/stream" || path == "/cancel" || path == "/late-error" || path == "/invalid-head" then
    let load : ContextAsync (Except String (Render.Payload Nat Nat)) := do
      try
        if path == "/cancel" then counts.modify fun (started, finished) => (started + 1, finished)
        if path == "/late-error" then return .error "deferred data failed"
        let context ← ContextAsync.getContext
        let readyTask := ready.result?.map fun
          | some () => Except.ok ()
          | none => Except.error (IO.userError "WEB_CANCELLED")
        Selectable.one #[
          .case (taskSelector readyTask) pure,
          .case context.doneSelector (fun _ => throw <| IO.userError "WEB_CANCELLED")]
        return .ok (.restore 1 42)
      finally
        if path == "/cancel" then counts.modify fun (started, finished) => (started, finished + 1)
    let page : Render.Document.Stream ContextAsync := {
      title := if path == "/invalid-head" then "" else "Streaming Lean page"
      head := site.css.map fun source => .stylesheet ("/" ++ source)
      body := .sequence <| [pure (.ok shell), settings.deferred Web.Integration.RenderFixture.component load] ++
        (site.entry.toList.map fun source => pure (.ok (.moduleScript { source := "/" ++ source }))) }
    return ← Reply.document scope page
  return .ok ((← site.respond request).getD (.full {
    status := 404
    headers := [("content-type", "text/plain; charset=utf-8")]
    body := "Not found\n".toUTF8 }))

def main (arguments : List String) : IO Unit := do
  let [directory] := arguments | throw <| IO.userError "expected client site directory"
  let site ← Site.load directory
  let ready ← IO.Promise.new
  let counts ← IO.mkRef (0, 0)
  let server ← (serve (.v4 ⟨.ofParts 127 0 0 1, 0⟩) (handler site ready counts)
    { limits := { timeoutMs := 15000 }, headerTimeoutMs := 5000,
      security := ⟨"http://127.0.0.1", false⟩ }).block
  let output ← IO.getStdout
  output.putStrLn ("http://127.0.0.1:" ++ toString server.address.port.toNat)
  output.flush
  let _ ← (← IO.getStdin).getLine
  server.stopAndWait.block
