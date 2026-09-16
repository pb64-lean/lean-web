import WasmStreamFixture.Main
import Server.Native.Render
import Server.Native.Server
import Server.Native.Site

open Std Async Web Web.Server Web.Server.Native Web.Render.Document
open Web.Integration.WasmStreamFixture

private inductive Operation where
  | text (key : String)
  | count (key : String)

private def effects : EffectSig where
  Operation := Operation
  Result | .text _ => String | .count _ => Nat
  Error _ := String

private abbrev Content := Render.Document.Content ContextAsync effects
private def keys := ["slow", "fast", "parent", "old", "nested", "detached", "fault", "iofail"]
private abbrev Waiters := List (String × IO.Promise Unit)
private abbrev Counts := List (String × Nat × Nat)

private def textReply (text : String) : Except Failure Reply := .ok (.full {
  headers := [("content-type", "text/plain; charset=utf-8")], body := text.toUTF8})

private def waitFor (waiters : Waiters) (counts : IO.Ref Counts) (key : String) : ContextAsync Unit := do
  counts.modify fun rows => rows.map fun (name, started, finished) =>
    if name == key then (name, started + 1, finished) else (name, started, finished)
  try
    let some (_, ready) := waiters.find? (·.1 == key) | throw <| IO.userError "unknown loader"
    let context ← ContextAsync.getContext
    let task := ready.result?.map fun
      | some () => Except.ok ()
      | none => Except.error (IO.userError "WEB_CANCELLED")
    Selectable.one #[.case (taskSelector task) pure,
      .case context.doneSelector (fun _ => throw <| IO.userError "WEB_CANCELLED")]
  finally
    counts.modify fun rows => rows.map fun (name, started, finished) =>
      if name == key then (name, started, finished + 1) else (name, started, finished)

private def interpreter (waiters : Waiters) (counts : IO.Ref Counts) :
    (op : effects.Operation) → ContextAsync (effects.Outcome op)
  | .text key => do
      waitFor waiters counts key
      if key == "iofail" then throw <| IO.userError "private loader detail"
      return .ok key
  | .count key => do waitFor waiters counts key; return .ok (42 : Nat)

private def textNode (identity text : String) : Content := .html <|
  .element ⟨.html, "p"⟩ [attr "id" identity] [] [] [.text text]

private def island (root : String) : Content := match (hydration root).body component (.initialize root) with
  | .ok body => .item body
  | .error _ => .failure ⟨"fixture-island", [], none⟩

private def deferred (key : String) (placeholder : Content) (next : String → Content) : Content :=
  .deferred key placeholder (do
    match ← Web.Task.perform (effects := effects) (.text key) with
    | .ok value => return next value
    | .error _ => return .failure ⟨"fixture-loader", [], none⟩)
    (fun error => textNode (key ++ "-error") error.code)

private def ordinaryBody : Content := .group [
  island "early",
  deferred "slow" (textNode "slow-pending" "Slow pending") (fun _ => textNode "slow-done" "Slow complete"),
  deferred "fast" (textNode "fast-pending" "Fast pending") (fun _ => .group [
    textNode "fast-done" "Fast complete", island "late",
    .tag "pre" [attr "id" "preformatted"] [.html (.text "\nLine")],
    textNode "escaped" "</template><script>globalThis.streamInjection = true</script> & 🦀"]),
  deferred "parent" (.group [island "temporary", textNode "parent-pending" "Parent pending",
      deferred "old" (textNode "old-pending" "Old pending") (fun _ => textNode "old-done" "Must be cancelled")])
    (fun _ => .group [textNode "parent-done" "Parent complete",
      .deferred "nested" (textNode "nested-pending" "Nested pending") (do
        match ← Web.Task.perform (effects := effects) (.count "nested") with
        | .ok value => return .group [textNode "nested-done" (Nat.repr value),
            .element ⟨.html, "table"⟩ [attr "id" "table"] [] [
              .element ⟨.html, "tbody"⟩ [] [] [
                .deferred "row" (.group []) (.pure (.html <|
                  .element ⟨.html, "tr"⟩ [] [] [] [.element ⟨.html, "td"⟩ [] [] [] [.text "Cell"]])) (fun _ => .group [])]],
            .element ⟨.svg, "svg"⟩ [attr "id" "svg"] [] [
              .deferred "circle" (.group []) (.pure (.html <|
                .element ⟨.svg, "circle"⟩ [attr "r" "10"] [] [] [])) (fun _ => .group [])]]
        | .error _ => return .failure ⟨"fixture-count", [], none⟩)
        (fun error => textNode "nested-error" error.code)]),
  .tag "section" [attr "id" "detached-owner"] [deferred "detached"
    (textNode "detached-pending" "Detached pending") (fun _ => textNode "detached-done" "Must stay detached")],
  deferred "fault" (textNode "fault-pending" "Error pending") (fun _ => .failure ⟨"expected-loader-error", [], none⟩),
  deferred "iofail" (textNode "iofail-pending" "I/O pending") (fun _ => textNode "iofail-done" "Unexpected success"),
  textNode "padding" (String.ofList (List.replicate 2048 'x'))]

private def foreignHtml (_boundary : Html.ForeignBoundary) (props : Codec.Value) : Except String (Option (Html Empty)) := do
  let identity ← (Codec.string.decode props).mapError (fun _ => "invalid props")
  return some (.element ⟨.html, "span"⟩ [attr "class" "server-foreign"] [] [] [.text ("server " ++ identity)])

private def handler (site : Site) (waiters : Waiters) (counts : IO.Ref Counts) : Handler := fun scope _ request => do
  let path := ({request.target with query := []} : Route.Target).print
  if path.startsWith "/release/" then
    let key := (path.drop 9).toString
    if let some (_, ready) := waiters.find? (·.1 == key) then ready.resolve ()
    return textReply "released"
  if path == "/metrics" then
    return textReply <| String.intercalate "," ((← counts.get).map fun (key, started, finished) =>
      key ++ ":" ++ toString started ++ ":" ++ toString finished)
  if path == "/stream" || path == "/cancel" || path == "/limit" then
    let body := if path == "/cancel" then deferred "slow" (textNode "shell" "Ready") (fun _ => .group [])
      else ordinaryBody
    let document : Render.Document.Stream ContextAsync effects := {
      title := "Streaming islands"
      head := site.streamingHead
      interpreter := some (interpreter waiters counts)
      body }
    return ← Reply.document scope document {} {
      render := {foreignHtml}
      chunkBytes := 64
      streaming := {maxConcurrent := 4, maxPending := if path == "/limit" then 1 else 32}}
  return .ok ((← site.respond request).getD (.full {status := 404, body := "Not found".toUTF8}))

def main (arguments : List String) : IO Unit := do
  let [directory] := arguments | throw <| IO.userError "expected site directory"
  let site ← Site.load directory
  let waiters ← keys.mapM fun key => return (key, ← IO.Promise.new)
  let counts ← IO.mkRef (keys.map fun key => (key, 0, 0))
  let server ← (serve (.v4 ⟨.ofParts 127 0 0 1, 0⟩) (handler site waiters counts)
    {limits := {timeoutMs := 30000}, headerTimeoutMs := 5000,
     security := ⟨"http://127.0.0.1", false⟩}).block
  let output ← IO.getStdout
  output.putStrLn ("http://127.0.0.1:" ++ toString server.address.port.toNat)
  output.flush
  discard <| (← IO.getStdin).getLine
  server.stopAndWait.block
