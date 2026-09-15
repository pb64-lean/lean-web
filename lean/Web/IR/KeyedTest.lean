import IR.KeyedTheorems

namespace Web.IR.KeyedTest

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def row (key selected : String) : Html.Tree String :=
  .element ⟨.html, "button"⟩ [.text ⟨none, "id"⟩ (some key)] []
    [{ eventType := .click, handle := fun _ => some (key ++ ":" ++ selected) }] [.text selected]

private def retained {before after : Html.Tree Msg} : Patch Msg before after → Bool
  | .keep => true
  | _ => false

private def handlers (cache : KeyedCache row) : List String :=
  cache.children.filterMap fun (_, tree) => match tree with
    | .element _ _ _ [⟨.click, _, handler, _, _⟩] _ => handler { facts := {}, button := 0 }
    | _ => none

def run : IO Unit := do
  let initial := KeyedCache.initialize row "rows" [("a", "A"), ("b", "B"), ("c", "C")]
  let unchanged := initial.refresh initial.values
  assertEqual "all equal selections reuse cached rows" (unchanged.reused, unchanged.rendered, unchanged.structural) (3, 0, false)
  match unchanged.patch.pack.patch with
  | .keyed children => assertEqual "equal selections emit only keep row patches" (children.pack.map fun (_, packed) => retained packed.patch) [true, true, true]
  | _ => throw <| IO.userError "missing keyed patch"
  let changed := initial.refresh [("a", "A"), ("b", "new"), ("c", "C")]
  assertEqual "one selected value renders one row" (changed.reused, changed.rendered, changed.structural) (2, 1, false)
  assertEqual "changed selection updates visible content" changed.patch.apply.textContent "AnewC"
  assertEqual "changed selection refreshes captured handler" (handlers changed.next) ["a:A", "b:new", "c:C"]
  let repeated := changed.next.refresh changed.next.values
  assertEqual "resulting cache reuses its new rows" (repeated.reused, repeated.rendered) (3, 0)
  let reordered := changed.next.refresh [("c", "C"), ("a", "A"), ("b", "new")]
  assertEqual "reorder uses structural fallback" reordered.structural true
  assertEqual "reorder preserves requested order" reordered.next.values [("c", "C"), ("a", "A"), ("b", "new")]
  assertEqual "reorder preserves tree meaning" reordered.patch.apply.textContent "CAnew"
  let inserted := initial.refresh [("a", "A"), ("b", "B"), ("c", "C"), ("d", "D")]
  assertEqual "append retains aligned prefix" (inserted.reused, inserted.rendered) (3, 1)
  assertEqual "append has complete tree" inserted.patch.apply.textContent "ABCD"
  let removed := initial.refresh [("a", "A")]
  assertEqual "deletion retains surviving prefix" (removed.reused, removed.rendered) (1, 0)
  assertEqual "deletion removes trailing rows" removed.patch.apply.textContent "A"
  let replacement := initial.refresh [("a", "A"), ("b", "new"), ("c", "C")] 0
  assertEqual "zero diff budget still keeps unchanged rows" (replacement.reused, replacement.rendered) (2, 1)
  assertEqual "zero diff budget preserves changed content" replacement.patch.apply.textContent "AnewC"
  let empty := initial.refresh []
  assertEqual "empty replacement has no rows" empty.next.values []
  assertEqual "empty replacement has no text" empty.patch.apply.textContent ""

end Web.IR.KeyedTest

def main : IO Unit := Web.IR.KeyedTest.run
