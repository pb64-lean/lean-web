import Core.Transition
import Html.Model

namespace Web.Integration.ImmediateFixture

open Html.Immediate

structure Model where
  count : Nat := 0
  messages : List String := []

inductive Msg where
  | trigger (name : String)
  | append (value : String)

def update (_props : String) (state : Model) (message : Msg) : Step EffectSig.empty Model Msg Empty :=
  .stay <| match message with
    | .trigger name => { count := state.count + 1, messages := state.messages ++ ["trigger:" ++ name] }
    | .append value => { state with messages := state.messages ++ [value] }

def errorName : Failure Error → String
  | .browser .unsupported => "unsupported"
  | .browser .denied => "denied"
  | .browser .targetMissing => "targetMissing"
  | .browser .invalidArgument => "invalidArgument"
  | .browser (.failed _) => "failed"
  | .invalidResult _ => "invalid"
  | .application _ => "domain"

def number (value : String) : Except String Nat :=
  match value.toNat? with | some value => .ok value | none => .error "Expected a natural number"

def capability (name : String) : Capability String Nat Nat :=
  ⟨name, id, number, number⟩

def result (label : String) (outcome : Except (Failure Empty) Unit) : Option Msg :=
  some (.append <| label ++ ":" ++ match outcome with | .ok _ => "ok" | .error error => errorName error)

def extension (state : Model) (label name : String) (event : Html.ClickData) : Request Msg :=
  .make (.extension (capability name) s!"{state.count}:{event.facts.trusted}") fun outcome =>
    some (.append <| label ++ ":" ++ match outcome with
      | .ok value => toString value
      | .error (.application value) => s!"domain:{value}"
      | .error error => errorName error)

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def button (rootId identity : String) (binding : Html.EventBinding Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [attr "id" (rootId ++ "-" ++ identity), attr "type" "button"] [] [binding] [.text identity]

def view (rootId : String) (state : Model) : Html Msg :=
  let action (name : String) (value : Action Unit Empty) : Html.EventBinding Msg := {
    eventType := .click
    handle := fun _ => some (.trigger name)
    immediate := .callback fun _ => some (.make value (result name)) }
  let custom (name : String) : Html Msg := button rootId name {
    eventType := .click
    handle := fun _ => some (.trigger name)
    immediate := .callback fun event => some (extension state name name event) }
  .element ⟨.html, "section"⟩ [] [] [] [
    .element ⟨.html, "output"⟩ [attr "id" (rootId ++ "-log")] [] [] [.text (String.intercalate "|" state.messages)],
    .element ⟨.html, "input"⟩ [attr "id" (rootId ++ "-target")] []
      [{ eventType := .focus, handle := fun _ => some (.append "nested:focus") }] [],
    .element ⟨.html, "a"⟩ [attr "id" (rootId ++ "-focus"), attr "href" "#unexpected"] []
      [{ action "focus" (.focus (.id (rootId ++ "-target"))) with policy := { preventDefault := true } }] [.text "Focus"],
    button rootId "open" (action "open" (.openWindow "/integration/ImmediateFixture/opened.html")),
    button rootId "invalid-url" (action "invalid-url" (.openWindow "javascript:alert(1)")),
    button rootId "clipboard" (action "clipboard" (.writeClipboard "Immediate 🦊 clipboard")),
    button rootId "nested" { eventType := .click, handle := fun _ => some (.append "nested:click") },
    .element ⟨.html, "a"⟩ [attr "id" (rootId ++ "-passive"), attr "href" "#passive"] []
      [{ eventType := .click, policy := { passive := true }, handle := fun _ => some (.append "passive") }] [.text "Passive"],
    custom "ordered", custom "domain", custom "malformed", custom "denied", custom "pending",
    custom "missing", custom "dispose", custom "activation", custom "expired"]

def component : Component EffectSig.empty String Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update := update
  view := view

def appInit (props : String) := component.initialState props
def appView (state : ComponentState String Model) := component.view state.props state.state
def appActivate (state : ComponentState String Model) := component.activate state.props state.state
def appUpdate (state : ComponentState String Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState String Model) (props : String) := component.transition state (.props props)

end Web.Integration.ImmediateFixture
