import IR.Transition
import IR.PatchTheorems

namespace Web.IR

variable {effects : EffectSig} {State Msg Output : Type}
variable {view : State → Html.Tree Msg} {before : State}

theorem view_step_preserves (transition : ViewStep effects State Msg Output view before) :
    transition.patch.apply = view transition.step.state := Patch.apply_eq transition.patch

theorem prepared_step_preserves (transition : ViewStep effects State Msg Output view before) :
    transition.pack.patch.patch.apply = view transition.pack.step.state :=
  view_step_preserves transition

end Web.IR
