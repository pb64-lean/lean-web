import Wasm.Input
import Wasm.Http

namespace Web.Wasm

namespace Runtime

inductive Message (Input Msg : Type) where
  | binding (source : String)
  | receive (input : Input)
  | application (message : Msg)
  | task (key : OperationKey) (value : Task Web.Http.effects Msg)

abbrev State Props Model := ComponentState Props Model

structure Settings (Input Props Model Msg Output : Type) where
  component : Component Web.Http.effects Props Model Msg Output (Html Msg)
  input : Input → Props
  initCodec : LeanWasm.Application.Codec Input
  outputCodec : LeanWasm.Application.Codec Output
  maxPendingEffects : Nat := 1024
  maxOutputsPerFrame : Nat := 1024

private def taskEffect (key : OperationKey) (operation : Web.Http.effects.Operation)
    (next : Web.Http.effects.Outcome operation → Task Web.Http.effects Msg) :
    Except String (LeanWasm.Application.Effect (Message Input Msg)) := do
  return {
    key := key.value
    call := ← Http.hostCall operation
    resume := fun completion => return .task key (next (← Http.outcome operation completion))
  }

private def plan (value : Plan Web.Http.effects Msg) : Except String
    (Array (LeanWasm.Application.Effect (Message Input Msg)) × Array String ×
      Array (OperationKey × Task Web.Http.effects Msg)) := do
  match value.validate with
  | .error (.duplicateOperation key) => throw s!"Duplicate operation {key.value}"
  | .ok _ => pure ()
  let mut effects := #[]
  let mut cancellations := #[]
  let mut ready := #[]
  for directive in value.directives do
    match directive with
    | .start key start =>
        match start.task with
        | .pure message => ready := ready.push (key, .pure message)
        | .request operation next => effects := effects.push (← taskEffect key operation next)
    | .cancel key => cancellations := cancellations.push key.value
    | .setSubscription _ _ | .removeSubscription _ =>
        throw "Component effect subscriptions are not available in the Wasm adapter"
  return (effects, cancellations, ready)

private partial def applyStep (settings : Settings Input Props Model Msg Output)
    (step : Step Web.Http.effects (State Props Model) Msg Output) :
    Except String (LeanWasm.Application.Transition (State Props Model) (Message Input Msg) Output) := do
  let (effects, cancellations, ready) ← plan step.plan
  let mut transition : LeanWasm.Application.Transition (State Props Model) (Message Input Msg) Output := {
    model := step.state
    effects
    cancelEffects := cancellations
    outputs := step.outputs.toArray
  }
  for (_, task) in ready do
    let .pure message := task | throw "A ready component task must be pure"
    let next := settings.component.transition transition.model (.message message)
    let prepared ← applyStep settings next
    transition := {
      model := prepared.model
      effects := transition.effects ++ prepared.effects
      cancelEffects := transition.cancelEffects ++ prepared.cancelEffects
      outputs := transition.outputs ++ prepared.outputs
    }
  return transition

private def activate (settings : Settings Input Props Model Msg Output) (state : State Props Model) :
    Except String (LeanWasm.Application.Transition (State Props Model) (Message Input Msg) Output) :=
  applyStep settings {
    state
    plan := settings.component.activate state.props state.state
  }

private def update (settings : Settings Input Props Model Msg Output) (state : State Props Model) :
    Message Input Msg → Except String
      (LeanWasm.Application.Transition (State Props Model) (Message Input Msg) Output)
  | .application message => applyStep settings (settings.component.transition state (.message message))
  | .receive input => applyStep settings (settings.component.transition state (.props (settings.input input)))
  | .binding source => do
      match ← dispatchBinding (settings.component.view state.props state.state) source with
      | [] => return .pure state
      | [message] => applyStep settings (settings.component.transition state (.message message))
      | _ => throw "One browser binding selected more than one component message"
  | .task key task =>
      match task with
      | .pure message => applyStep settings (settings.component.transition state (.message message))
      | .request operation next => return {
          model := state
          effects := #[← taskEffect key operation next]
        }

private def messageCodec (input : LeanWasm.Application.Codec Input) :
    LeanWasm.Application.Codec (Message Input Msg) where
  encode
    | .binding source => source
    | .receive value =>
        "{\"kind\":\"receive\",\"value\":" ++ input.encode value ++ "}"
    | .application _ | .task _ _ => "null"
  decode source := do
    let value ← LeanWasm.Json.Parser.parse source
    match value with
    | .object fields =>
        match fields.find? (fun field => field.1 == "kind") with
        | some (_, .string "receive") =>
            match fields.find? (fun field => field.1 == "value") with
            | some (_, value) => return .receive (← input.decode value.encode)
            | none => throw "A receive message requires a value"
        | _ => return .binding source
    | _ => throw "A component browser message must be an object"

def description (settings : Settings Input Props Model Msg Output) :
    LeanWasm.Application.Description (State Props Model) Input (Message Input Msg) String Output where
  initCodec := settings.initCodec
  messageCodec := messageCodec settings.initCodec
  viewCodec := LeanWasm.Application.Codec.rawJson
  outputCodec := settings.outputCodec
  init input :=
    let props := settings.input input
    activate settings (settings.component.initialState props)
  update := update settings
  view state := encodeViewText (settings.component.view state.props state.state)
  maxPendingEffects := settings.maxPendingEffects
  maxOutputsPerFrame := settings.maxOutputsPerFrame

end Runtime

end Web.Wasm
