import IR.ModelTheorems

namespace Web.IR.Test

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) :
    IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def source : Html.SourceLocation := ⟨"Example.lean", 8, 4⟩

private def page (state : String × Bool) : Html String :=
  .located source <|
    .element ⟨.html, "main"⟩ [.text ⟨none, "class"⟩ (some "page")] []
      [{ eventType := .click, handle := fun _ => some state.1 }] [
        .fragment [.text "prefix:"],
        .conditional "choice" state.2 (.text state.1) (.text "empty"),
        .keyed "rows" [("second", .text "2"), ("first", .text "1")],
        .component ⟨"footer", "Footer", "single"⟩ (.text ":footer"),
        .foreign {identity := "chart", adapter := "chart-module", host := ⟨.html, "div"⟩}]

private def resultText (view : View String) : String := view.interpret.textContent

private def checkHandler (view : View String) (expected : String) : IO Unit := do
  match view.interpret with
  | .element _ _ _ [event] _ =>
    match event with
    | ⟨.click, _, handler, _, _⟩ =>
      assertEqual "handler uses selected state" (handler { facts := {}, button := 0 }) (some expected)
    | _ => throw <| IO.userError "unexpected event kind"
  | _ => throw <| IO.userError "missing routed handler"

def run : IO Unit := do
  let compiled := compile page
  let dynamic := fallback page
  for state in [("alpha", true), ("beta", false), ("gamma", true)] do
    let expected := "prefix:" ++ (if state.2 then state.1 else "empty") ++ "21:footer"
    assertEqual "lowered view meaning" (resultText (compiled.evaluate state)) expected
    assertEqual "dynamic fallback meaning" (resultText (dynamic.evaluate state)) expected
    checkHandler (compiled.evaluate state) state.1
    checkHandler (dynamic.evaluate state) state.1
  match lower (page ("alpha", true)) with
  | .located actual _ => assertEqual "source location retained" actual source
  | _ => throw <| IO.userError "missing source location"
  let template : StaticTemplate :=
    { identity := "table-row", context := ⟨some ⟨.html, "tbody"⟩⟩,
      tree := .element ⟨.html, "tr"⟩ [] [] [
        .element ⟨.html, "td"⟩ [] [] [.text "cell"]] }
  assertEqual "static insertion context" template.context.parent (some ⟨.html, "tbody"⟩)
  assertEqual "static template interpretation" (resultText (.static template)) "cell"
  let mixed : View String := .fragment [.static template, .dynamic (page ("value", true))]
  assertEqual "mixed static and fallback regions" (resultText mixed) "cellprefix:value21:footer"

end Web.IR.Test

def main : IO Unit := Web.IR.Test.run
