import IR.Patch

namespace Web.IR

structure SelectedView (State Msg Selected : Type) where
  select : State → Selected
  render : Selected → View Msg
  equal : Selected → Selected → Bool
  equal_sound : ∀ before after, equal before after = true → before = after

def SelectedView.ofProjection [DecidableEq Selected] (select : State → Selected)
    (render : Selected → View Msg) : SelectedView State Msg Selected where
  select := select
  render := render
  equal := fun before after => decide (before = after)
  equal_sound := fun _ _ => of_decide_eq_true

structure SelectedCache (description : SelectedView State Msg Selected) where
  selected : Selected
  view : View Msg
  represents : view.interpret = (description.render selected).interpret

def SelectedView.initialize (description : SelectedView State Msg Selected) (state : State) :
    SelectedCache description :=
  let selected := description.select state
  ⟨selected, description.render selected, rfl⟩

structure SelectedUpdate {description : SelectedView State Msg Selected} (before : SelectedCache description) where
  next : SelectedCache description
  patch : Patch Msg before.view.interpret next.view.interpret
  reused : Bool

def SelectedView.refresh (description : SelectedView State Msg Selected)
    (before : SelectedCache description) (state : State) (budget : Nat := 256) : SelectedUpdate before :=
  if description.equal before.selected (description.select state) then
    ⟨before, .keep, true⟩
  else
    let next := description.initialize state
    ⟨next, diff before.view next.view budget, false⟩

end Web.IR
