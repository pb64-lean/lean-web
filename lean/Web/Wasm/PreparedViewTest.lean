import Wasm.PreparedView
import Wasm.Runtime

open Web Web.Wasm

private def check (value : Bool) (message : String) : IO Unit :=
  unless value do throw (IO.userError message)

private def replace (source : Codec.Value) (path : List ViewUpdate.Segment)
    (value : Codec.Value) : Except String Codec.Value := do
  match path, source with
  | [], _ => return value
  | .index index :: rest, .array children =>
      let some child := children[index]? | throw "Missing child"
      return .array (children.set index (← replace child rest value))
  | .field name :: rest, .object fields =>
      let some (_, child) := fields.find? (·.1 == name) | throw "Missing field"
      let updated ← replace child rest value
      return .object (fields.map fun (key, child) => (key, if key == name then updated else child))
  | _, _ => throw "Invalid patch path"

private def applyChanges (source : Codec.Value) (changes : List ViewUpdate.Change) :=
  changes.foldlM (fun source change => replace source change.path change.value) source

private def button (state : Nat) : Html Nat := .element ⟨.html, "button"⟩ [] [] [{
  eventType := .click
  handle := fun _ => some state
  immediate := .callback fun _ => some {
    operation := .writeClipboard (toString state)
    success := fun _ => some state
    failure := fun _ _ => none
  }
}] [.text "unchanged label"]

private def textInput (state : Nat) : Html Nat := .control {
  identity := "editor"
  state := { snapshot := { draft := .text (toString state) } }
  handle := fun _ => some state
} (.element ⟨.html, "input"⟩ [] [] [] [])

private def form (state : Nat) (children : List (Html Nat)) : Html Nat :=
  .form { identity := "form", handle := fun _ => some state }
    (.element ⟨.html, "form"⟩ [] [] [] children)

private def foreignView (state : Nat) : Html Nat :=
  .foreign { identity := "chart", adapter := "chart", host := ⟨.html, "div"⟩ }
    (.typed Codec.string Codec.string (toString state) fun _ => some state)

private def cases : List (Html Nat) := [
  .text "", .text "changed", .fragment [], .fragment [button 1],
  .fragment [button 2, .text "new"], button 1, button 2,
  .element ⟨.html, "span"⟩ [] [] [] [.text "x"],
  .element ⟨.html, "div"⟩ [.text ⟨none, "class"⟩ (some "active")] [.tabIndex 0] [] [.text "y"],
  .conditional "branch" true (button 1) (textInput 2),
  .conditional "branch" false (button 1) (textInput 2),
  .keyed "rows" [("a", button 1), ("b", button 2)],
  .keyed "rows" [("b", button 2), ("a", button 1)],
  .keyed "rows" [("a", button 2)],
  .component ⟨"row", "counter", "a"⟩ (button 1),
  .component ⟨"row", "counter", "a"⟩ (button 2),
  .located ⟨"fixture.lean", 1, 2⟩ (button 1),
  .located ⟨"fixture.lean", 2, 3⟩ (button 2),
  textInput 1, textInput 2,
  form 1 [textInput 1], form 2 [textInput 2, button 2],
  foreignView 1, foreignView 2,
  .raw { identity := "rich", source := .deliberatelyTrusted "<b>one</b>" },
  .raw { identity := "rich", source := .sanitize "article" "<b>two</b>" }]

private def sample : BindingHandler Nat → BindingInput
  | .event address _ => .event address Browser.eventInputEmpty
  | .control address _ => .control address ⟨1, .edit, { draft := .text "typed" }, "insertText", some "d"⟩
  | .form address _ => .form address (.reset [])
  | .foreign address _ => .foreign address (.string "result")

private def compareBindings (view : Html Nat) (prepared : PreparedView Nat) : IO Unit := do
  for handler in compileBindingHandlers view do
    let input := sample handler
    let some (_, cached) := prepared.bindings.find? handler.address
      | throw (IO.userError s!"Prepared binding missing: {handler.address}")
    check ((← IO.ofExcept (cached.messages input)) == (← IO.ofExcept (handler.messages input)))
      "Prepared binding changed captured state"

def main : IO Unit := do
  for before in cases do
    let (old, _) ← IO.ofExcept (PreparedView.prepare id before)
    check (old.value == (← IO.ofExcept (encodeViewValue before))) "Initial prepared encoding differs"
    compareBindings before old
    for after in cases do
      let (next, changes) ← IO.ofExcept (PreparedView.prepare id after (some old))
      let expected ← IO.ofExcept (encodeViewValue after)
      check (next.value == expected) "Prepared encoding differs from the full interpreter"
      check ((← IO.ofExcept (applyChanges old.value changes)) == expected) "Prepared patch changed the result"
      compareBindings after next
  let (old, _) ← IO.ofExcept (PreparedView.prepare id (button 1))
  let (next, changes) ← IO.ofExcept (PreparedView.prepare id (button 2) (some old))
  check changes.isEmpty "Callback-only update changed the DOM encoding"
  compareBindings (button 1) old
  compareBindings (button 2) next
  let invalid : List (Html Nat) := [
    .keyed "rows" [("same", button 1), ("same", button 2)],
    .element ⟨.html, "div"⟩ [.text ⟨none, "onclick"⟩ (some "run()") ] [] [] [],
    .control { identity := "wrong", state := { snapshot := { draft := .text "" } }, handle := fun _ => none }
      (.element ⟨.html, "div"⟩ [] [] [] []),
    .form { identity := "wrong", handle := fun _ => none } (button 1)]
  for view in invalid do
    check (!(PreparedView.prepare id view).isOk && !(encodeViewValue view).isOk)
      "Prepared validation accepted invalid semantic HTML"
  IO.println "Prepared view encoding, patches, captured handlers, and validation passed"
