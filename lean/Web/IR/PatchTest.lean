import IR.PatchTheorems
import IR.SelectorTheorems

namespace Web.IR.PatchTest

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def page (label : String) (reversed : Bool) : View String :=
  .element ⟨.html, "section"⟩ [.text ⟨none, "id"⟩ (some label)] [.customBoolean "hidden" reversed]
    [{ eventType := .click, handle := fun _ => some label }] [
      .conditional "branch" reversed (.text "yes") (.text "no"),
      .keyed "rows" (if reversed then [("b", .text "B"), ("a", .text label)]
        else [("a", .text label), ("b", .text "B")]),
      .component ⟨"footer", "Footer", "one"⟩ (.dynamic (.text "!"))]

private def cache : SelectedView (String × Nat) String String :=
  SelectedView.ofProjection Prod.fst (fun value => page value false)

private def replaces {before after : Html.Tree Unit} : Patch Unit before after → Bool
  | .replace _ => true
  | _ => false

private def inputTransitions : IO Unit := do
  let input (type : String) (properties : List Html.Property := []) : View Unit :=
    .element ⟨.html, "input"⟩ [.text ⟨none, "type"⟩ (some type)] properties [] []
  let field (draft : Forms.Draft) (child : View Unit) : View Unit :=
    .control { identity := "field", state := { snapshot := { draft } }, handle := fun _ => none } child
  let text := field (.text "draft") (input "text")
  let file := field (.files []) (input "file")
  assertEqual "text to file replaces the control" (replaces (diff text file)) true
  assertEqual "file to text replaces the control" (replaces (diff file text)) true
  assertEqual "checked to text replaces the input" (replaces (diff (input "radio") (input "text"))) true
  assertEqual "type property overrides the attribute"
    (replaces (diff (input "text") (input "text" [.customText "type" "FILE"]))) true
  assertEqual "password reveal retains the control"
    (replaces (diff (field (.text "draft") (input "password")) text)) false

def run : IO Unit := do
  inputTransitions
  for budget in [0, 1, 2, 256] do
    let result := (diff (page "old" false) (page "new" true) budget).apply
    assertEqual "replacement and sparse budgets produce the same text" result.textContent "yesBnew!"
    match result with
    | .element _ attributes properties [event] _ =>
      assertEqual "changed attributes" attributes [.text ⟨none, "id"⟩ (some "new")]
      assertEqual "changed properties" properties [.customBoolean "hidden" true]
      match event with
      | ⟨.click, _, handler, _, _⟩ =>
        assertEqual "captured handler state" (handler { facts := {}, button := 0 }) (some "new")
      | _ => throw <| IO.userError "unexpected event"
    | _ => throw <| IO.userError "missing element"
  let initial := cache.initialize ("first", 0)
  let unrelated := cache.refresh initial ("first", 42)
  assertEqual "unrelated state reuses the checked view" unrelated.reused true
  assertEqual "unrelated state keeps semantic text" unrelated.patch.apply.textContent "nofirstB!"
  let changed := cache.refresh unrelated.next ("second", 42)
  assertEqual "selected state invalidates cache" changed.reused false
  assertEqual "selected state changes semantic text" changed.patch.apply.textContent "nosecondB!"
  let repeated := cache.refresh changed.next ("second", 99)
  assertEqual "refreshed cache remains reusable" repeated.reused true
  let inserted := (diff (.fragment [] : View String) (.fragment [.text "a", .fragment [.text "b"]])).apply
  assertEqual "positional insertion" inserted.textContent "ab"
  let removed := (diff (.keyed "rows" [("a", .text "a"), ("b", .text "b")] : View String)
    (.keyed "rows" [("b", .text "changed")])).apply
  assertEqual "keyed deletion and update" removed.textContent "changed"

end Web.IR.PatchTest

def main : IO Unit := Web.IR.PatchTest.run
