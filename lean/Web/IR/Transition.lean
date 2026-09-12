import Core.Transition
import IR.Patch

namespace Web.IR

variable {effects : EffectSig} {State Msg Output : Type}

structure ViewStep (effects : EffectSig) (State Msg Output : Type)
    (view : State → Html.Tree Msg) (before : State) where
  step : Step effects State Msg Output
  patch : Patch Msg (view before) (view step.state)

structure PreparedStep (effects : EffectSig) (State Msg Output : Type) where
  step : Step effects State Msg Output
  patch : SomePatch Msg

def ViewStep.pack {view : State → Html.Tree Msg} {before : State}
    (transition : ViewStep effects State Msg Output view before) :
    PreparedStep effects State Msg Output :=
  ⟨transition.step, transition.patch.pack⟩

end Web.IR
