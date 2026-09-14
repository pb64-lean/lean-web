import Wasm.Input
import Wasm.Effect

namespace Web.Wasm

namespace Runtime

inductive Message (effects : EffectSig) (Input Msg : Type) where
  | binding (generation : Nat) (source : String)
  | receive (input : Input)
  | application (message : Msg)
  | task (key : OperationKey) (value : Task effects Msg)

structure ActiveTask (Msg : Type) where
  key : OperationKey
  cancelled : Option Msg

structure ActiveSubscription (effects : EffectSig) (Msg : Type) where
  key : OperationKey
  source : Subscription effects Msg
  binding : EffectSubscription effects source.operation

structure PresentedView (Msg : Type) where
  generation : Nat
  bindings : List (BindingHandler Msg)

structure State (effects : EffectSig) (Input Props Model Msg : Type) where
  input : Input
  component : ComponentState Props Model
  tasks : Array (ActiveTask Msg) := #[]
  subscriptions : Array (ActiveSubscription effects Msg) := #[]
  bindingGeneration : Nat := 0
  currentView : Option (Html Msg) := none
  presentedViews : Array (PresentedView Msg) := #[]

structure Settings (effects : EffectSig) (Input Props Model Msg Output : Type) where
  component : Component effects Props Model Msg Output (Html Msg)
  interpreter : EffectInterpreter effects
  input : Input → Props
  initCodec : LeanWasm.Application.Codec Input
  outputCodec : LeanWasm.Application.Codec Output
  maxPendingEffects : Nat := 1024
  maxSubscriptions : Nat := 4096
  maxRetainedBindings : Nat := 16384
  maxOutputsPerFrame : Nat := 1024
  maxImmediateMessages : Nat := 1024
  maxRetainedViews : Nat := 1025
  maxInputChars : Nat := 16 * 1024 * 1024
  maxFrameChars : Nat := 16 * 1024 * 1024

private def withoutTask (tasks : Array (ActiveTask Msg)) (key : OperationKey) :
    Array (ActiveTask Msg) :=
  tasks.filter (·.key != key)

private def withoutSubscription (subscriptions : Array (ActiveSubscription effects Msg))
    (key : OperationKey) : Array (ActiveSubscription effects Msg) :=
  subscriptions.filter (·.key != key)

private def taskEffect (interpreter : EffectInterpreter effects) (key : OperationKey)
    (operation : effects.Operation) (next : effects.Outcome operation → Task effects Msg) :
    Except String (LeanWasm.Application.Effect (Message effects Input Msg)) := do
  let adapted ← interpreter.task operation
  return {
    key := key.value
    call := adapted.call
    resume := fun completion => return .task key (next (← adapted.complete completion))
  }

private structure PreparedPlan (effects : EffectSig) (Input Props Model Msg : Type) where
  state : State effects Input Props Model Msg
  effects : Array (LeanWasm.Application.Effect (Message effects Input Msg)) := #[]
  cancellations : Array String := #[]
  ready : Array Msg := #[]

private def preparePlan (settings : Settings effects Input Props Model Msg Output)
    (state : State effects Input Props Model Msg) (plan : Plan effects Msg) :
    Except String (PreparedPlan effects Input Props Model Msg) := do
  match plan.validate with
  | .error (.duplicateOperation key) => throw s!"Duplicate operation {key.value}"
  | .ok _ => pure ()
  let mut prepared : PreparedPlan effects Input Props Model Msg := { state }
  for directive in plan.directives do
    let key := directive.key
    let replacedTask := prepared.state.tasks.find? (·.key == key)
    let hadTask := replacedTask.isSome
    let removeCurrent := fun state => {
      state with
      tasks := withoutTask state.tasks key
      subscriptions := withoutSubscription state.subscriptions key
    }
    match directive with
    | .start _ start =>
        if let some message := replacedTask.bind (·.cancelled) then
          prepared := { prepared with ready := prepared.ready.push message }
        if hadTask then
          prepared := { prepared with cancellations := prepared.cancellations.push key.value }
        prepared := { prepared with state := removeCurrent prepared.state }
        match start.task with
        | .pure message => prepared := { prepared with ready := prepared.ready.push message }
        | .request operation next =>
            prepared := {
              prepared with
              state := { prepared.state with
                tasks := prepared.state.tasks.push ⟨key, start.cancelled⟩ }
              effects := prepared.effects.push (← taskEffect settings.interpreter key operation next)
            }
    | .cancel _ =>
        if let some message := replacedTask.bind (·.cancelled) then
          prepared := { prepared with ready := prepared.ready.push message }
        prepared := {
          prepared with
          state := removeCurrent prepared.state
          cancellations := prepared.cancellations.push key.value
        }
    | .setSubscription _ source =>
        if let some message := replacedTask.bind (·.cancelled) then
          prepared := { prepared with ready := prepared.ready.push message }
        if hadTask then
          prepared := { prepared with cancellations := prepared.cancellations.push key.value }
        let state := removeCurrent prepared.state
        let binding ← settings.interpreter.subscription source.operation
        prepared := { prepared with state := { state with
          subscriptions := state.subscriptions.push ⟨key, source, binding⟩ } }
    | .removeSubscription _ =>
        if hadTask then
          prepared := { prepared with cancellations := prepared.cancellations.push key.value }
        prepared := { prepared with state := removeCurrent prepared.state }
  return prepared

private structure Applied (effects : EffectSig) (Input Props Model Msg Output : Type) where
  transition : LeanWasm.Application.Transition (State effects Input Props Model Msg)
    (Message effects Input Msg) Output
  remaining : Nat

private def mergeTransition
    (left right : LeanWasm.Application.Transition (State effects Input Props Model Msg)
      (Message effects Input Msg) Output) :
    LeanWasm.Application.Transition (State effects Input Props Model Msg)
      (Message effects Input Msg) Output := Id.run do
  let mut effects := left.effects
  let mut cancellations := left.cancelEffects
  for key in right.cancelEffects do
    let queued := effects.any (·.key == key)
    effects := effects.filter (·.key != key)
    if !queued && !cancellations.contains key then
      cancellations := cancellations.push key
  for effect in right.effects do
    effects := effects.filter (·.key != effect.key)
    effects := effects.push effect
  return {
    model := right.model
    effects
    cancelEffects := cancellations
    outputs := left.outputs ++ right.outputs
  }

private partial def applyStepWithFuel (settings : Settings effects Input Props Model Msg Output)
    (fuel : Nat) (state : State effects Input Props Model Msg)
    (step : Step effects (ComponentState Props Model) Msg Output) :
    Except String (Applied effects Input Props Model Msg Output) := do
  let prepared ← preparePlan settings { state with component := step.state } step.plan
  let mut transition : LeanWasm.Application.Transition (State effects Input Props Model Msg)
      (Message effects Input Msg) Output := {
    model := prepared.state
    effects := prepared.effects
    cancelEffects := prepared.cancellations
    outputs := step.outputs.toArray
  }
  let mut remaining := fuel
  for message in prepared.ready do
    if remaining == 0 then throw "Component immediate message limit exceeded"
    remaining := remaining - 1
    let next := settings.component.transition transition.model.component (.message message)
    let result ← applyStepWithFuel settings remaining transition.model next
    remaining := result.remaining
    transition := mergeTransition transition result.transition
  return { transition, remaining }

private def applyStep (settings : Settings effects Input Props Model Msg Output)
    (state : State effects Input Props Model Msg)
    (step : Step effects (ComponentState Props Model) Msg Output) :
    Except String (LeanWasm.Application.Transition (State effects Input Props Model Msg)
      (Message effects Input Msg) Output) := do
  return (← applyStepWithFuel settings settings.maxImmediateMessages state step).transition

private def activate (settings : Settings effects Input Props Model Msg Output) (input : Input) :
    Except String (LeanWasm.Application.Transition (State effects Input Props Model Msg)
      (Message effects Input Msg) Output) :=
  let props := settings.input input
  let component := settings.component.initialState props
  applyStep settings { input, component } {
    state := component
    plan := settings.component.activate component.props component.state
  }

private def continueTask (settings : Settings effects Input Props Model Msg Output)
    (state : State effects Input Props Model Msg) (key : OperationKey) (task : Task effects Msg) :
    Except String (LeanWasm.Application.Transition (State effects Input Props Model Msg)
      (Message effects Input Msg) Output) := do
  let some active := state.tasks.find? (·.key == key)
    | throw s!"Completed task {key.value} is not active"
  let state := { state with tasks := withoutTask state.tasks key }
  match task with
  | .pure message =>
      applyStep settings state
        (settings.component.transition state.component (.message message))
  | .request operation next => return {
      model := { state with tasks := state.tasks.push active }
      effects := #[← taskEffect settings.interpreter key operation next]
    }

private def update (settings : Settings effects Input Props Model Msg Output)
    (state : State effects Input Props Model Msg) : Message effects Input Msg → Except String
      (LeanWasm.Application.Transition (State effects Input Props Model Msg)
        (Message effects Input Msg) Output)
  | .application message =>
      applyStep settings state
        (settings.component.transition state.component (.message message))
  | .receive input =>
      let state := { state with input }
      applyStep settings state
        (settings.component.transition state.component (.props (settings.input input)))
  | .binding generation source => do
      let some presented := state.presentedViews.find? (·.generation == generation)
        | throw s!"Browser binding generation {generation} is no longer available"
      match ← dispatchBindingHandlers presented.bindings source with
      | [] => return .pure state
      | [message] =>
          applyStep settings state
            (settings.component.transition state.component (.message message))
      | _ => throw "One browser binding selected more than one component message"
  | .task key task => continueTask settings state key task

private def messageField (fields : Array (String × LeanWasm.Json.Value))
    (name : String) : Except String LeanWasm.Json.Value :=
  match fields.filter (·.1 == name) with
  | #[(_, value)] => pure value
  | #[] => throw s!"A component browser message requires field {name}"
  | _ => throw s!"A component browser message field {name} occurs more than once"

private def messageCodec (input : LeanWasm.Application.Codec Input) :
    LeanWasm.Application.Codec (Message effects Input Msg) where
  encode
    | .binding generation source =>
        "{\"kind\":\"binding\",\"generation\":" ++
          LeanWasm.Wire.jsonString (toString generation) ++ ",\"value\":" ++ source ++ "}"
    | .receive value =>
        "{\"kind\":\"receive\",\"value\":" ++ input.encode value ++ "}"
    | .application _ | .task _ _ => "null"
  decode source := do
    let value ← LeanWasm.Json.Parser.parse source
    match value with
    | .object fields =>
        match ← messageField fields "kind" with
        | .string "binding" =>
            let .string generation ← messageField fields "generation"
              | throw "A binding generation must be a natural decimal string"
            let some generation := generation.toNat?
              | throw "A binding generation must be a natural decimal string"
            return .binding generation (← messageField fields "value").encode
        | .string "receive" =>
            return .receive (← input.decode (← messageField fields "value").encode)
        | .string kind => throw s!"Unsupported component browser message kind {kind}"
        | _ => throw "A component browser message kind must be text"
    | _ => throw "A component browser message must be an object"

private def subscriptions (state : State effects Input Props Model Msg) :
    Array (LeanWasm.Application.Subscription (Message effects Input Msg)) :=
  state.subscriptions.map fun active => {
    key := active.key.value
    selector := active.binding.selector
    eventType := active.binding.eventType
    options := active.binding.options
    decode := fun source => do
      match ← active.binding.decode source with
      | .ok result => return .application (active.source.success result)
      | .error error => return .application (active.source.failure error)
  }

private def currentPresentedView (state : State effects Input Props Model Msg) :
    Except String (Html Msg) :=
  match state.currentView with
  | some view => pure view
  | none => throw "The current browser binding view is unavailable"

def retainPresentedView (settings : Settings effects Input Props Model Msg Output)
    {HostMessage HostOutput : Type}
    (transition : LeanWasm.Application.Transition (State effects Input Props Model Msg)
      HostMessage HostOutput) : Except String
      (LeanWasm.Application.Transition (State effects Input Props Model Msg)
        HostMessage HostOutput) := do
  if settings.maxRetainedViews == 0 then
    throw "The retained browser view limit must be positive"
  let state := transition.model
  let generation := state.bindingGeneration + 1
  let view := settings.component.view state.component.props state.component.state
  let entry : PresentedView Msg := {
    generation
    bindings := compileBindingHandlers view
  }
  let views := state.presentedViews.push entry
  let overflow := views.size - settings.maxRetainedViews
  return { transition with model := {
    state with
    bindingGeneration := generation
    currentView := some view
    presentedViews := (views.toList.drop overflow).toArray
  } }

def transitionDescription (settings : Settings effects Input Props Model Msg Output) :
    LeanWasm.Application.Description (State effects Input Props Model Msg) Input
      (Message effects Input Msg) String Output where
  initCodec := settings.initCodec
  messageCodec := messageCodec settings.initCodec
  viewCodec := LeanWasm.Application.Codec.rawJson
  outputCodec := settings.outputCodec
  init := activate settings
  update := update settings
  view state := do
    let current ← currentPresentedView state
    encodeViewText current
  subscriptions := subscriptions
  maxPendingEffects := settings.maxPendingEffects
  maxSubscriptions := settings.maxSubscriptions
  maxRetainedBindings := settings.maxRetainedBindings
  maxOutputsPerFrame := settings.maxOutputsPerFrame
  maxInputChars := settings.maxInputChars
  maxFrameChars := settings.maxFrameChars

def description (settings : Settings effects Input Props Model Msg Output) :
    LeanWasm.Application.Description (State effects Input Props Model Msg) Input
      (Message effects Input Msg) String Output :=
  let base := transitionDescription settings
  { base with
    init := fun input => base.init input >>= retainPresentedView settings
    update := fun state message => base.update state message >>= retainPresentedView settings
  }

end Runtime

end Web.Wasm
