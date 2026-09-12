import Core.Transition
import Html.Model

namespace Web.Integration.DevFixture

def label : String := "Development fixture"

def effects : EffectSig where
  Operation := Unit
  Result _ := Nat
  Error _ := String

inductive Msg where
  | increment | later | arrived (count : Nat) | failed

def messageName : Msg → String
  | .increment => "increment" | .later => "later" | .arrived _ => "arrived" | .failed => "failed"

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def button (name title : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [attr "id" name, attr "type" "button"] []
    [{ eventType := .click, policy := {}, handle := fun _ => some message }] [.text title]

def component : Component effects Unit Nat Msg Empty (Html Msg) where
  init _ := 0
  receive _ _ state := .stay state
  update _ state
    | .increment => .stay (state + 1)
    | .arrived count => .stay (state + count)
    | .failed => .stay state
    | .later => ⟨state, .single (.start ⟨"timer"⟩ (TaskStart.ofTask
        (Task.perform (effects := effects) ()) Msg.arrived (fun _ => .failed))), []⟩
  activate _ _ := .empty
  view _ state := .element ⟨.html, "main"⟩ [] [] [] [
    .element ⟨.html, "h1"⟩ [attr "id" "label"] [] [] [.text label],
    .element ⟨.html, "output"⟩ [attr "id" "count"] [] [] [.text (toString state)],
    button "increment" "Increment" .increment, button "later" "Add later" .later]

def appInit (_props : Unit) := component.initialState ()
def appView (state : ComponentState Unit Nat) := component.view state.props state.state
def appActivate (state : ComponentState Unit Nat) := component.activate state.props state.state
def appUpdate (state : ComponentState Unit Nat) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Unit Nat) (_props : Unit) := component.transition state (.props ())
def appCount (state : ComponentState Unit Nat) : Nat := state.state

end Web.Integration.DevFixture
