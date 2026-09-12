import Core.Transition
import Core.PlanTheorems
import Html.Model
import Runtime.Identity

namespace Web.Runtime

structure ComponentInstance (Props State : Type) where
  reference : InstanceRef
  current : ComponentState Props State

inductive PreparationError where
  | inactiveOwner (reference : InstanceRef)
  | invalidPlan (error : PlanError)
  | invalidView (errors : List Html.ValidationError)
  deriving Repr

structure PreparedComponent (effects : EffectSig) (Props State Msg Output : Type) where
  owner : ComponentInstance Props State
  view : Html Msg
  plan : Plan effects Msg
  outputs : List Output
  planValid : plan.Valid
  viewValid : view.validate = []

private def validatePrepared (owner : ComponentInstance Props State) (view : Html Msg)
    (plan : Plan effects Msg) (outputs : List Output) :
    Except PreparationError (PreparedComponent effects Props State Msg Output) :=
  match validPlan : plan.validate with
  | .error error => .error (.invalidPlan error)
  | .ok () =>
    if validView : view.validate = [] then
      .ok ⟨owner, view, plan, outputs, (Plan.validate_iff_valid plan).mp validPlan, validView⟩
    else
      .error (.invalidView view.validate)

def prepareMount (component : Component effects Props State Msg Output (Html Msg))
    (owners : Ownership) (reference : InstanceRef) (props : Props) :
    Except PreparationError (PreparedComponent effects Props State Msg Output) := do
  unless owners.isLive reference do throw (.inactiveOwner reference)
  let current := component.initialState props
  validatePrepared ⟨reference, current⟩ (component.view props current.state)
    (component.activate props current.state) []

def prepareInput (component : Component effects Props State Msg Output (Html Msg))
    (owners : Ownership) (owner : ComponentInstance Props State)
    (input : ComponentInput Props Msg) :
    Except PreparationError (PreparedComponent effects Props State Msg Output) := do
  unless owners.isLive owner.reference do throw (.inactiveOwner owner.reference)
  let next := component.transition owner.current input
  validatePrepared { owner with current := next.state }
    (component.view next.state.props next.state.state) next.plan next.outputs

end Web.Runtime
