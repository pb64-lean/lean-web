import Syntax.Syntax

open scoped Web.Syntax

namespace Web.Syntax.Test

inductive Message where
  | edit (text : String)
  | increment
  deriving DecidableEq, Repr

private def label (value : Nat) : Html Message := html! span [class := "count"] { {Html.text (toString value)} }

private def page (value : String) : Html Message := html! div [id := "root", optional title := none] {
  "<literal>",
  input [disabled := false, prop value := value, prop tabIndex := (2 : Int),
    on input := fun payload => some (.edit payload.value)] {},
  {label 3},
  custom (⟨.svg, "svg"⟩) [] {
    custom (⟨.svg, "circle"⟩) [attr "r" := "10"] {}
  },
  custom (⟨.html, "task-widget"⟩) [attr "aria-label" := "Task", boolAttr "active" := true,
    property (.customInteger "count" 7),
    event ({ eventType := .custom "ready", handle := fun _ => some .increment })] {},
  keyed "items" {"a" => "A", "b" => {label 4}}
}

private def unicodeNode : Html Message := /- λ -/ html! div {}

private def multilineNode : Html Message :=
  html! div {}

private def richEvents : Html Message := html! div [
  on pointerDown := fun payload => some (.edit payload.pointerType),
  on wheel := fun payload => some (.edit (toString payload.deltaY)),
  on dragStart := fun payload => some (.edit ((payload.dataTransfer.bind (·.get? "text/plain")).getD "")),
  on paste := fun payload => some (.edit ((payload.clipboard.bind (·.get? "text/plain")).getD ""))] {}

component! Counter where
  effects := EffectSig.empty
  props := Nat
  state := Nat
  messages := Message
  outputs := Nat
  init := fun props => props
  receive := fun _ props _ => Step.stay props
  update := fun _ state message => match message with
    | .increment => { state := state + 1, outputs := [state + 1] }
    | .edit _ => Step.stay state
  view := fun _ state => label state

private def handwritten : Component EffectSig.empty Nat Nat Message Nat (Html Message) := {
  init := fun props => props
  receive := fun _ props _ => Step.stay props
  update := fun _ state message => match message with
    | .increment => { state := state + 1, outputs := [state + 1] }
    | .edit _ => Step.stay state
  view := fun _ state => label state }

example : Counter.component = handwritten := rfl

example (value : String) :
    (html! div [id := value] { "text" } : Html Message).interpret =
      Html.Tree.element ⟨.html, "div"⟩ [.text ⟨none, "id"⟩ (some value)] [] [] [.text "text"] := by
  simp [Html.Builder.located, Html.Builder.element, Html.Builder.text, Html.interpret]

example : (html! section { p { "Text", br }, input [type := "text"] } : Html Message).interpret =
    (html! section [] { p [] { "Text", br [] {} }, input [type := "text"] {} } : Html Message).interpret := by
  simp [Html.Builder.located, Html.Builder.element, Html.Builder.text, Html.interpret]

/-- error: Unknown HTML element 'misspelled'; use custom (elementName) for an explicit extension or namespace -/
#guard_msgs in
#check (html! misspelled [] {} : Html Message)

/-- error: Unknown attribute 'clas'; use attr "name" := value or attribute (value) for an explicit extension -/
#guard_msgs in
#check (html! div [clas := "x"] {} : Html Message)

/-- error: Duplicate attribute 'id' -/
#guard_msgs in
#check (html! div [id := "one", id := "two"] {} : Html Message)

/-- error: Duplicate key 'a' -/
#guard_msgs in
#check (html! keyed "items" {"a" => "one", "a" => "two"} : Html Message)

/-- error: Unknown property 'count'; use property (value) for an explicit extension -/
#guard_msgs in
#check (html! input [prop count := 3] {} : Html Message)

/-- error: Unknown event 'keypress'; use event (binding) for an explicit extension -/
#guard_msgs in
#check (html! input [on keypress := fun _ => none] {} : Html Message)

/--
error: Application type mismatch: The argument
  "no"
has type
  String
but is expected to have type
  Bool
in the application
  Html.Attribute.boolean { localName := "disabled" } "no"
-/
#guard_msgs (error, drop info) in
#check (html! input [disabled := "no"] {} : Html Message)

/--
error: Application type mismatch: The argument
  true
has type
  Bool
but is expected to have type
  String
in the application
  Html.Property.value true
-/
#guard_msgs (error, drop info) in
#check (html! input [prop value := true] {} : Html Message)

/-- error: Missing component field 'props' -/
#guard_msgs in
component! Missing where
  effects := EffectSig.empty

/-- error: Duplicate component field 'effects' -/
#guard_msgs in
component! Duplicate where
  effects := EffectSig.empty
  effects := EffectSig.empty

private def assertEqual [DecidableEq α] [Repr α] (name : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{name}: expected {repr expected}, got {repr actual}"

def run : IO Unit := do
  match richEvents.interpret with
  | .element _ _ _ events _ =>
    assertEqual "built-in event names" (events.map (·.eventType.name)) ["pointerdown", "wheel", "dragstart", "paste"]
  | _ => throw <| IO.userError "unexpected rich event view"
  assertEqual "literal text and extracted helpers" (page "draft").interpret.textContent "<literal>3A4"
  assertEqual "public model validation" (page "draft").validate []
  match page "draft" with
  | .located source _ =>
    assertEqual "source file" (source.file.endsWith "SyntaxTest.lean") true
    assertEqual "source line" (decide (source.line > 0)) true
  | _ => throw <| IO.userError "missing source metadata"
  match unicodeNode, multilineNode with
  | .located unicodeSource _, .located multilineSource _ =>
    assertEqual "Unicode source column" unicodeSource.column 56
    assertEqual "multiline source line" multilineSource.line (unicodeSource.line + 3)
    assertEqual "multiline source column" multilineSource.column 8
  | _, _ => throw <| IO.userError "missing source metadata"
  match (page "draft").interpret with
  | .element _ attributes _ _ (_ :: .element _ _ properties [binding] [] :: _) =>
    assertEqual "optional attribute absence" (attributes.map Html.Attribute.serializedValue) [some "root", none]
    assertEqual "typed properties" properties [.value "draft", .tabIndex 2]
    match binding with
    | ⟨.input, _, handler, _, _⟩ =>
      assertEqual "typed event payload" (handler { facts := {}, value := "edited", inputType := "insertText" })
        (some (.edit "edited"))
    | _ => throw <| IO.userError "wrong typed event"
  | _ => throw <| IO.userError "unexpected expanded tree"
  let first := Counter.component.initialState 8
  let incremented := Counter.component.transition first (.message .increment)
  assertEqual "named initialization" first.state 8
  assertEqual "named message transition" incremented.state.state 9
  assertEqual "named output transition" incremented.outputs [9]
  let received := Counter.component.transition incremented.state (.props 20)
  assertEqual "named props transition" received.state.state 20
  assertEqual "stable component identity" Counter.identity "Web.Syntax.Test.Counter"
  assertEqual "explicit action identity" (Counter.action "search").value "Web.Syntax.Test.Counter/search"

end Web.Syntax.Test

def main : IO Unit := Web.Syntax.Test.run
