import Wasm.Runtime

namespace Web.Wasm

namespace Runtime

abbrev Message (effects : EffectSig) (Input Msg : Type) :=
  ProgramMessage effects Unit Input Msg

abbrev State (effects : EffectSig) (_Input Props Model Msg : Type) :=
  ProgramState effects Unit (ComponentState Props Model) (ComponentState Props Model) Msg

def ProgramState.component
    (state : ProgramState effects Unit (ComponentState Props Model) Snapshot Msg) := state.value

def PresentedView.component (view : PresentedView (ComponentState Props Model) Msg) := view.snapshot

def presentedView (state : State effects Input Props Model Msg) (generation : Nat) :
    Except String (PresentedView (ComponentState Props Model) Msg) :=
  state.presented generation

structure Settings (effects : EffectSig) (Input Props Model Msg Output : Type) where
  component : Component effects Props Model Msg Output (Html Msg)
  interpreter : EffectInterpreter effects
  input : Input → Props
  resolveInput : Input → Except String Props := fun value => .ok (input value)
  initial : Input → Props → Except String (ComponentState Props Model) :=
    fun _ props => .ok (component.initialState props)
  initCodec : LeanWasm.Application.Codec Input
  outputCodec : LeanWasm.Application.Codec Output
  recover : Props → Model → String → Except String (Step effects Model Msg Output) :=
    fun _ _ message => .error message
  maxPendingEffects : Nat := 1024
  maxResourceScopes : Nat := 4096
  maxSubscriptions : Nat := 4096
  maxRetainedBindings : Nat := 16384
  maxOutputsPerFrame : Nat := 1024
  maxImmediateMessages : Nat := 1024
  maxRetainedViews : Nat := 1025
  maxCapturedBindings : Nat := 1024
  maxInputChars : Nat := 16 * 1024 * 1024
  maxFrameChars : Nat := 16 * 1024 * 1024

private def change (step : Step effects (ComponentState Props Model) Msg Output) :
    Change effects Unit (ComponentState Props Model) Msg Output := {
  state := step.state
  plans := #[⟨(), step.plan⟩]
  outputs := step.outputs.toArray
}

def program (settings : Settings effects Input Props Model Msg Output) :
    Program effects Unit Input (ComponentState Props Model)
      (ComponentState Props Model) Msg Output where
  initial := fun input => do
    let props ← settings.resolveInput input
    settings.initial input props
  activate := fun state => pure <| change {
    state
    plan := settings.component.activate state.props state.state
  }
  receive := fun state input => do
    let props ← settings.resolveInput input
    pure <| change (settings.component.transition state (.props props))
  update := fun state message =>
    pure <| change (settings.component.transition state (.message message))
  present := fun state =>
    pure (state, settings.component.view state.props state.state)
  live := fun _ _ => true
  resourceScopes := fun _ => #[{ key := "component:root" }]
  hostError := fun state _ message active => do
    let next ← settings.recover state.props state.state message
    pure <| change {
      state := { state with state := next.state }
      plan := if active then next.plan else .empty
      outputs := next.outputs
    }

def programSettings (settings : Settings effects Input Props Model Msg Output) :
    ProgramSettings effects Unit Input (ComponentState Props Model)
      (ComponentState Props Model) Msg Output where
  program := program settings
  effects := {
    interpreter := settings.interpreter
    sameScope := fun _ _ => true
    scopeKey := fun _ => "component:root"
  }
  initCodec := settings.initCodec
  outputCodec := settings.outputCodec
  maxPendingEffects := settings.maxPendingEffects
  maxResourceScopes := settings.maxResourceScopes
  maxSubscriptions := settings.maxSubscriptions
  maxRetainedBindings := settings.maxRetainedBindings
  maxOutputsPerFrame := settings.maxOutputsPerFrame
  maxImmediateMessages := settings.maxImmediateMessages
  maxRetainedViews := settings.maxRetainedViews
  maxCapturedBindings := settings.maxCapturedBindings
  maxInputChars := settings.maxInputChars
  maxFrameChars := settings.maxFrameChars

def transitionDescription (settings : Settings effects Input Props Model Msg Output) :
    LeanWasm.Application.Description (State effects Input Props Model Msg) Input
      (Message effects Input Msg) String Output :=
  programTransitionDescription (programSettings settings)

def description (settings : Settings effects Input Props Model Msg Output) :
    LeanWasm.Application.Description (State effects Input Props Model Msg) Input
      (Message effects Input Msg) String Output :=
  programDescription (programSettings settings)

def retainPresentedView (settings : Settings effects Input Props Model Msg Output)
    {HostMessage HostOutput : Type}
    (transition : LeanWasm.Application.Transition (State effects Input Props Model Msg)
      HostMessage HostOutput) :=
  Web.Wasm.Runtime.retainProgramView (programSettings settings) transition

end Runtime

end Web.Wasm
