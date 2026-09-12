import Core.Transition

namespace Web

theorem Program.evolve_preserves (program : Program effects Model Msg InitialData View)
    (invariant : Model → Prop)
    (preserved : ∀ state message, invariant state → invariant (program.update state message).1)
    (state : Model) (messages : List Msg) (initial : invariant state) :
    invariant (program.evolve state messages) := by
  induction messages generalizing state with
  | nil => exact initial
  | cons message rest ih =>
    exact ih (program.update state message).1 (preserved state message initial)

theorem Program.initial_execution_preserves
    (program : Program effects Model Msg InitialData View) (invariant : Model → Prop)
    (initialized : ∀ input, invariant (program.init input))
    (preserved : ∀ state message, invariant state → invariant (program.update state message).1)
    (input : InitialData) (messages : List Msg) :
    invariant (program.evolve (program.init input) messages) :=
  program.evolve_preserves invariant preserved _ messages (initialized input)

theorem Step.mapMessages_state (f : α → β) (step : Step effects State α Output) :
    (step.mapMessages f).state = step.state := rfl

theorem Step.mapOutputs_state (f : α → β) (step : Step effects State Msg α) :
    (step.mapOutputs f).state = step.state := rfl

theorem Component.transition_preserves
    (component : Component effects Props State Msg Output View)
    (invariant : Props → State → Prop)
    (messages : ∀ props state message, invariant props state →
      invariant props (component.update props state message).state)
    (received : ∀ oldProps newProps state, invariant oldProps state →
      invariant newProps (component.receive oldProps newProps state).state)
    (current : ComponentState Props State) (input : ComponentInput Props Msg)
    (valid : invariant current.props current.state) :
    invariant (component.transition current input).state.props
      (component.transition current input).state.state := by
  cases input with
  | message message => exact messages current.props current.state message valid
  | props props => exact received current.props props current.state valid

theorem Component.initialState_preserves
    (component : Component effects Props State Msg Output View)
    (invariant : Props → State → Prop)
    (initialized : ∀ props, invariant props (component.init props)) (props : Props) :
    invariant (component.initialState props).props (component.initialState props).state :=
  initialized props

end Web
