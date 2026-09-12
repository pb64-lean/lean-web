import Html.ModelTheorems
import Html.Map

namespace Web.Html.Test

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) :
    IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private inductive Message where
  | edit (value : String) (selection : Option Selection) (composing : Bool)
  | click (button : Int)
  deriving DecidableEq, Repr

private def input : EventBinding Message where
  eventType := .input
  handle := fun payload => some (.edit payload.value payload.selection payload.composing)

private def click : EventBinding Message where
  eventType := .click
  policy := { preventDefault := true }
  handle := fun payload => some (.click payload.button)

private def foreignBoundary : ForeignBoundary :=
  { identity := "editor", adapter := "editor-module", host := ⟨.html, "section"⟩ }

private def duplicate : Html Message :=
  .keyed "rows" [("same", .text "a"), ("same", .text "b")]

private def page (active : Bool) : Html Message :=
  .element ⟨.svg, "svg"⟩ [] [] [] [
    .element ⟨.svg, "foreignObject"⟩ [] [] [] [
      .element ⟨.html, "input"⟩
        [.text ⟨none, "value"⟩ (some "initial"), .boolean ⟨none, "disabled"⟩ false]
        [.value "draft", .checked true] [input, click] []],
    .conditional "panel" active
      (.component ⟨"content", "Panel", "one"⟩
        (.fragment [.text "<literal>", .foreign foreignBoundary])) duplicate]

def run : IO Unit := do
  assertEqual "active branch validation" (validate (page true)) []
  assertEqual "inactive duplicate becomes active" (validate (page false))
    [⟨["panel", "rows"], .duplicateKey "rows" "same"⟩]
  assertEqual "literal text and foreign opacity" (interpret (page true)).textContent "<literal>"
  assertEqual "keyed text order" (interpret (page false)).textContent "ab"
  let selection : Selection := ⟨⟨1⟩, ⟨3⟩, .backward⟩
  let payload : InputData :=
    { facts := { trusted := true }, value := "a😀b", inputType := "insertCompositionText",
      composing := true, selection := some selection }
  assertEqual "typed input snapshot" (input.handle payload)
    (some (.edit "a😀b" (some selection) true))
  assertEqual "mapped typed input" ((input.map (fun _ => "edited")).handle payload)
    (some "edited")
  assertEqual "mapped branch validation" ((page false).map (fun _ => "event")).validate
    (page false).validate
  assertEqual "mapped boundary text" ((page true).map (fun _ => "event")).interpret.textContent
    "<literal>"
  match ((page true).map (fun _ => "event")).interpret with
  | .element _ _ _ _ [.element _ _ _ _ [.element _ _ _ (first :: _) []], _] =>
    match first with
    | ⟨.input, policy, handle⟩ =>
      assertEqual "mapped event policy" policy input.policy
      assertEqual "mapped tree event" (handle payload) (some "event")
    | _ => throw <| IO.userError "mapped input event type changed"
  | _ => throw <| IO.userError "mapped tree structure changed"
  let invalid : EventBinding Message := { click with policy := { passive := true, preventDefault := true } }
  let invalidElement : Html Message := .element ⟨.html, "button"⟩ [] [] [invalid] []
  assertEqual "passive cancellation rejection" (validate invalidElement)
    [⟨[], .passiveCancellation ⟨.html, "button"⟩ .click⟩]
  match interpret (page true) with
  | .element outer _ _ _ [.element inner _ _ _ [.element control attributes properties events []], _] =>
    assertEqual "outer namespace" outer.space .svg
    assertEqual "foreignObject namespace" inner.space .svg
    assertEqual "nested HTML namespace" control.space .html
    assertEqual "attribute presence" (attributes.map Attribute.serializedValue) [some "initial", none]
    assertEqual "live properties remain distinct" properties [.value "draft", .checked true]
    assertEqual "listeners retained" events.length 2
  | _ => throw <| IO.userError "unexpected namespaced tree"
  assertEqual "distinct keyed siblings" (firstDuplicate ["a", "b", "c"]) none
  assertEqual "duplicate key location" (firstDuplicate ["a", "b", "c", "b"]) (some "b")

end Web.Html.Test

def main : IO Unit := Web.Html.Test.run
