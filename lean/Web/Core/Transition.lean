import Core.Plan

namespace Web

structure Step (effects : EffectSig) (State Msg Output : Type) where
  state : State
  plan : Plan effects Msg := .empty
  outputs : List Output := []

def Step.stay (state : State) : Step effects State Msg Output := ⟨state, .empty, []⟩

def Step.mapMessages (f : α → β) (step : Step effects State α Output) :
    Step effects State β Output :=
  { step with plan := step.plan.map f }

def Step.mapOutputs (f : α → β) (step : Step effects State Msg α) :
    Step effects State Msg β :=
  { step with outputs := step.outputs.map f }

structure Program (effects : EffectSig) (Model Msg InitialData View : Type) where
  init : InitialData → Model
  activate : Model → Plan effects Msg := fun _ => .empty
  update : Model → Msg → Model × Plan effects Msg
  view : Model → View

structure Component (effects : EffectSig) (Props State Msg Output View : Type) where
  init : Props → State
  activate : Props → State → Plan effects Msg := fun _ _ => .empty
  receive : Props → Props → State → Step effects State Msg Output
  update : Props → State → Msg → Step effects State Msg Output
  view : Props → State → View

structure ComponentState (Props State : Type) where
  props : Props
  state : State

inductive ComponentInput (Props Msg : Type) where
  | message (value : Msg)
  | props (value : Props)

def Component.initialState (component : Component effects Props State Msg Output View)
    (props : Props) : ComponentState Props State :=
  ⟨props, component.init props⟩

def Component.transition (component : Component effects Props State Msg Output View)
    (current : ComponentState Props State) (input : ComponentInput Props Msg) :
    Step effects (ComponentState Props State) Msg Output :=
  let (props, next) := match input with
    | .message message => (current.props, component.update current.props current.state message)
    | .props props => (props, component.receive current.props props current.state)
  ⟨⟨props, next.state⟩, next.plan, next.outputs⟩

def Program.evolve (program : Program effects Model Msg InitialData View)
    (state : Model) : List Msg → Model
  | [] => state
  | message :: rest => program.evolve (program.update state message).1 rest

def Step.mapEffects (mapping : EffectMap source target) (step : Step source State Msg Output) :
    Step target State Msg Output := { step with plan := step.plan.mapEffects mapping }

def Component.mapEffects (mapping : EffectMap source target)
    (component : Component source Props State Msg Output View) :
    Component target Props State Msg Output View where
  init := component.init
  activate props state := (component.activate props state).mapEffects mapping
  receive previous next state := (component.receive previous next state).mapEffects mapping
  update props state message := (component.update props state message).mapEffects mapping
  view := component.view

def Component.left (component : Component leftEffects Props State Msg Output View) :
    Component (EffectSig.sum leftEffects rightEffects) Props State Msg Output View := component.mapEffects .left

def Component.right (component : Component rightEffects Props State Msg Output View) :
    Component (EffectSig.sum leftEffects rightEffects) Props State Msg Output View := component.mapEffects .right

end Web
