import Browser.Browser
import Codec.Model

namespace Web.Browser.TestFixture

abbrev effects : EffectSig := ⟨Nat, fun _ => Nat, fun _ => String⟩

def view : Html String := .located ⟨"input.lean", 23, 8⟩ <|
  .element ⟨.html, "input"⟩ [.text ⟨none, "aria-label"⟩ (some "draft"), .boolean ⟨none, "hidden"⟩ false]
    [.value "A🦊B", .checked true, .tabIndex (-2)]
    [{ eventType := .input
       policy := { phase := .capture, preventDefault := true, propagation := .stop }
       handle := fun input => input.selection.map fun selection =>
         input.value ++ ":" ++ input.data.getD "missing" ++ ":" ++ toString selection.start.value ++
           ":" ++ toString selection.stop.value ++ ":" ++ toString input.composing }]
    []

def task : Task effects String :=
  (Task.perform (effects := effects) 7).bind fun outcome =>
    .pure <| match outcome with
      | .ok value => "result:" ++ toString value
      | .error error => "error:" ++ error

def plan : Plan effects String := ⟨[
  .start ⟨"load"⟩ { task, cancelled := some "cancelled" },
  .setSubscription ⟨"watch"⟩ ⟨11, fun value => "change:" ++ toString value, id⟩]⟩

def program : Program effects Nat Nat Nat (Html Nat) where
  init initial := initial + 1
  update state message := (state + message, .empty)
  view state := .text (toString state)

def step : Step effects Nat String String := ⟨10, plan, ["first", "second"]⟩

def current : ComponentState String Nat := ⟨"props", 12⟩

def controlFixture : Html String :=
  .control ⟨"field", { snapshot := {} }, {}, fun input => match input with
    | .observe observation => some (toString observation.serial ++ ":" ++
        snapshotKind observation.snapshot ++ ":" ++ snapshotText observation.snapshot ++ ":" ++
        toString (snapshotChecked observation.snapshot) ++ ":" ++
        String.intercalate "," (snapshotOptions observation.snapshot).toList ++ ":" ++
        snapshotCapability observation.snapshot ++ ":" ++ toString (snapshotCanSelect observation.snapshot))
    | .replace _ => none, .native⟩ (.element ⟨.html, "input"⟩ [] [] [] [])

def formFixture : Html String :=
  .form ⟨"form", .intercept, (fun input =>
    let controls := match input with
      | .reset controls | .hydrateAdopt controls => controls
      | .submit submission => submission.controls
    let names := String.intercalate "," (controls.map (·.identity))
    some (names ++ match input with
      | .submit submission => match submission.submitter with
        | some submitter => ":" ++ submitter.name ++ ":" ++ submitter.value ++ ":" ++ submitter.action
        | none => ":none"
      | .reset _ => ":reset"
      | .hydrateAdopt _ => ":hydrate")), false⟩ (.element ⟨.html, "form"⟩ [] [] [] [])

def branches : Html String := .fragment [
  .conditional "choice" true (.text "selected") (.text "inactive"),
  .keyed "rows" [("a", .text "first"), ("b", .text "second")],
  .component ⟨"body", "Editor", "one"⟩ (.text "component"),
  .foreign {
    identity := "chart", adapter := "plot", host := ⟨.svg, "svg"⟩
    attributes := [.text ⟨some "http://www.w3.org/1999/xlink", "xlink:href"⟩ (some "#data")],
    properties := [.customText "label" "series", .customBoolean "visible" true, .customInteger "count" 3]}
    (.typed (Codec.pair Codec.string (Codec.list Codec.bool)) Codec.string
      ("series", [true, false]) (fun value => some ("selected:" ++ value)))]

def events : Html String := .element ⟨.html, "div"⟩ [] [] [
  { eventType := .click
    policy := { passive := true }
    handle := fun input => some (toString input.button ++ ":" ++ toString input.facts.trusted ++
      ":" ++ toString input.modifiers.controlKey) },
  { eventType := .keyDown
    policy := { propagation := .stopImmediate }
    handle := fun input => some (input.key ++ ":" ++ input.code ++ ":" ++ toString input.repeating ++
      ":" ++ toString input.composing ++ ":" ++ toString input.modifiers.metaKey) },
  { eventType := .compositionEnd
    handle := fun input => some (input.data ++ ":" ++ input.value) },
  { eventType := .custom "refresh"
    reads := [.target "name" "id"]
    handle := fun input => some (toString input.cancelable ++ ":" ++ toString input.bubbles ++
      match input.property? "name" with | some (.string name) => ":" ++ name | _ => "") }] []

def error : Runtime.TreeError :=
  .duplicateChild ⟨19, 12345678901234567890, [⟨"items", "Input", "a\"b"⟩]⟩ "slot" "x"

def owners : Runtime.Ownership :=
  let initial := Runtime.Ownership.init 19
  match initial.mount (Runtime.Ownership.root 19) ⟨"items", "Input", "a"⟩ with
  | .error _ => initial
  | .ok (next, parent) =>
    match next.mount parent ⟨"label", "Text", "one"⟩ with
    | .error _ => next
    | .ok (next, _) => next

end Web.Browser.TestFixture
