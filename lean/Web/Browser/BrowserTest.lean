import Browser.Browser

open Web Web.Browser

namespace Web.Browser.Test

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def eventSnapshots : IO Unit := do
  let input := eventInputSelection
    (eventInputText (eventInputValue eventInputEmpty "A🦊B") "insertText" "🦊" true true)
    1 3 "backward" true
  let binding : Html.EventBinding (String × Nat × Nat × Bool) := {
    eventType := .input
    handle := fun data => data.selection.map fun selection =>
      (data.value, selection.start.value, selection.stop.value,
        data.composing && selection.direction == .backward) }
  ensure (eventMessages binding input == #[("A🦊B", 1, 3, true)])
    "input snapshots changed UTF-16 selection offsets or composition state"
  let absent := eventInputSelection input 0 0 "none" false
  ensure (eventMessages binding absent == #[]) "absent selection must remain absent"
  ensure (eventMessages binding input == #[("A🦊B", 1, 3, true)])
    "event snapshot setters changed an earlier input value"
  let keyboard : Html.EventBinding String := {
    eventType := .keyDown
    handle := fun data => if data.modifiers.metaKey && data.composing then some data.key else none }
  let keyboardInput := eventInputModifiers
    (eventInputKeyboard eventInputEmpty "Process" "KeyA" false true) false false true false
  ensure (eventMessages keyboard keyboardInput == #["Process"])
    "keyboard snapshot omitted modifiers or composition state"
  let change : Html.EventBinding (Bool × Bool) := {
    eventType := .change
    handle := fun data => some (data.checked, data.selected) }
  let selected ← IO.ofExcept <| EventInput.decode <| .object [
    ("checked", .bool true), ("selected", .bool true)]
  ensure (eventMessages change selected == #[(true, true)])
    "change events lost checked or selected state"
  ensure (eventMessages change {} == #[(false, false)])
    "absent checked and selected state must default to false"
  let custom : Html.EventBinding (Option Codec.Value × Option Codec.Value) := {
    eventType := .custom "scroll"
    reads := [.target "top" "scrollTop", ⟨"nested", ["detail", "item"]⟩]
    handle := fun data => some (data.property? "top", data.property? "nested") }
  let customInput ← IO.ofExcept <| EventInput.decode <| .object [
    ("type", .string "scroll"), ("properties", .object [
      ("top", .number "75"), ("nested", .object [("name", .string "item")])])]
  ensure (eventMessages custom customInput == #[(some (.number "75"), some (.object [("name", .string "item")]))])
    "Custom event properties were not preserved through decoding"
  ensure ((custom.map id).reads == custom.reads) "Mapped event bindings lost requested properties"
  ensure (!(EventInput.decode (.object [("properties", .array [])])).isOk)
    "An event properties object must not accept an array"

private def viewBoundaries : IO Unit := do
  let source : Html.SourceLocation := ⟨"Fixture.lean", 12, 5⟩
  let view : Html Unit := .located source <| .conditional "pane" false
    (.keyed "inactive" [("same", .text "a"), ("same", .text "b")])
    (.component ⟨"slot", "Counter", "one"⟩ (.text "active"))
  ensure (htmlKind view == "located" && htmlSource view == #[source])
    "source boundary was not retained"
  let some branch := (htmlChildren view)[0]? | throw (IO.userError "missing branch")
  ensure (htmlIdentity branch == "pane" && !htmlCondition branch)
    "conditional identity or choice was not retained"
  let some child := (htmlChildren branch)[0]? | throw (IO.userError "missing active child")
  ensure ((htmlChildren branch).size == 1) "inactive branches were exposed to rendering"
  ensure (htmlSlot child == "slot" && htmlComponentType child == "Counter" &&
    htmlComponentKey child == "one") "component identity was not retained"
  ensure (attributePresent (.text ⟨none, "value"⟩ (some "")))
    "an empty attribute value must remain present"
  ensure (!attributePresent (.boolean ⟨none, "checked"⟩ false))
    "a false Boolean attribute must be absent"

private abbrev effects : EffectSig := {
  Operation := Nat
  Result _ := Nat
  Error _ := String }

private def taskContinuations : IO Unit := do
  let task : Task effects String := (Task.perform (effects := effects) 7).bind fun outcome =>
    .pure <| match outcome with
      | .ok value => toString value
      | .error reason => reason
  ensure (taskKind task == "request" && (taskValues task).isEmpty)
    "a request must not expose a completed message"
  let some request := (taskRequests (effects := effects) task)[0]? |
    throw (IO.userError "missing typed request")
  ensure (requestOperation (effects := effects) request == 7) "request operation was changed"
  ensure (taskValues (requestSuccess (effects := effects) request 42) == #["42"])
    "successful outcome did not resume the typed continuation"
  ensure (taskValues (requestError (effects := effects) request "denied") == #["denied"])
    "failed outcome did not resume the typed continuation"
  let plan : Plan effects String := ⟨[
    .start ⟨"request"⟩ { task, cancelled := some "cancelled" },
    .cancel ⟨"request"⟩]⟩
  ensure (planErrors plan == #["request"])
    "duplicate task identities must remain visible before host execution"

end Web.Browser.Test

def main : IO Unit := do
  Web.Browser.Test.eventSnapshots
  Web.Browser.Test.viewBoundaries
  Web.Browser.Test.taskContinuations
