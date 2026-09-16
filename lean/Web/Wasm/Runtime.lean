import Wasm.CapturedBindings
import Wasm.Effect
import Wasm.ViewUpdate
import Wasm.PreparedView

namespace Web.Wasm.Runtime

structure ScopedMessage (Scope Msg : Type) where
  scope : Scope
  value : Msg

structure ActiveTask (Scope Msg : Type) where
  scope : Scope
  key : OperationKey
  hostKey : String
  cancelled : Option Msg
  resources : ResourceLifetime := .task

structure ActiveSubscription (effects : EffectSig) (Scope Msg : Type) where
  scope : Scope
  key : OperationKey
  instanceId : Nat
  source : Subscription effects Msg
  binding : EffectSubscription effects source.operation

structure Effects (effects : EffectSig) (Scope Msg : Type) where
  tasks : Array (ActiveTask Scope Msg) := #[]
  subscriptions : Array (ActiveSubscription effects Scope Msg) := #[]
  nextTask : Nat := 0
  nextSubscription : Nat := 0

structure EffectSettings (effects : EffectSig) (Scope : Type) where
  interpreter : EffectInterpreter effects
  sameScope : Scope → Scope → Bool
  scopeKey : Scope → String

private def sameOperation (settings : EffectSettings effects Scope)
    (leftScope : Scope) (leftKey : OperationKey) (rightScope : Scope)
    (rightKey : OperationKey) : Bool :=
  settings.sameScope leftScope rightScope && leftKey == rightKey

private def withoutOperation (settings : EffectSettings effects Scope)
    (state : Effects effects Scope Msg) (scope : Scope) (key : OperationKey) :
    Effects effects Scope Msg := {
  state with
  tasks := state.tasks.filter fun active =>
    !sameOperation settings active.scope active.key scope key
  subscriptions := state.subscriptions.filter fun active =>
    !sameOperation settings active.scope active.key scope key
}

private def effect (settings : EffectSettings effects Scope) (hostKey : String)
    (resources : ResourceLifetime)
    (scope : Scope) (operation : effects.Operation)
    (next : effects.Outcome operation → Task effects Msg)
    (resume : String → Scope → Task effects Msg → HostMsg) :
    Except String (LeanWasm.Application.Effect HostMsg) := do
  let adapted ← settings.interpreter.task operation
  return {
    key := hostKey
    resourceScope := some (match resources with
      | .task => "task:" ++ hostKey
      | .component => settings.scopeKey scope)
    call := adapted.call
    resume := fun completion =>
      return resume hostKey scope (next (← adapted.complete completion))
  }

structure PreparedEffects (effects : EffectSig) (Scope Msg HostMsg : Type) where
  state : Effects effects Scope Msg
  effects : Array (LeanWasm.Application.Effect HostMsg) := #[]
  cancellations : Array String := #[]
  ready : Array (ScopedMessage Scope Msg) := #[]

def Effects.preparePlan (settings : EffectSettings effects Scope)
    (state : Effects effects Scope Msg) (scope : Scope) (plan : Plan effects Msg)
    (resume : String → Scope → Task effects Msg → HostMsg) :
    Except String (PreparedEffects effects Scope Msg HostMsg) := do
  match plan.validate with
  | .error (.duplicateOperation key) => throw s!"Duplicate operation {key.value}"
  | .ok _ => pure ()
  let mut prepared : PreparedEffects effects Scope Msg HostMsg := { state }
  for directive in plan.directives do
    let key := directive.key
    let replacedTask := prepared.state.tasks.find? fun active =>
      sameOperation settings active.scope active.key scope key
    let removeCurrent := fun current => withoutOperation settings current scope key
    match directive with
    | .start _ start =>
        if let some active := replacedTask then
          if let some message := active.cancelled then
            prepared := { prepared with ready := prepared.ready.push ⟨scope, message⟩ }
          prepared := { prepared with cancellations := prepared.cancellations.push active.hostKey }
        prepared := { prepared with state := removeCurrent prepared.state }
        match start.task with
        | .pure message =>
            prepared := { prepared with ready := prepared.ready.push ⟨scope, message⟩ }
        | .request operation next =>
            let hostKey := "effect:" ++ toString prepared.state.nextTask
            let active : ActiveTask Scope Msg := ⟨scope, key, hostKey, start.cancelled, start.resources⟩
            prepared := {
              prepared with
              state := { prepared.state with
                nextTask := prepared.state.nextTask + 1
                tasks := prepared.state.tasks.push active }
              effects := prepared.effects.push
                (← effect settings hostKey start.resources scope operation next resume)
            }
    | .cancel _ =>
        if let some active := replacedTask then
          if let some message := active.cancelled then
            prepared := { prepared with ready := prepared.ready.push ⟨scope, message⟩ }
          prepared := { prepared with cancellations := prepared.cancellations.push active.hostKey }
        prepared := { prepared with state := removeCurrent prepared.state }
    | .setSubscription _ source =>
        if let some active := replacedTask then
          if let some message := active.cancelled then
            prepared := { prepared with ready := prepared.ready.push ⟨scope, message⟩ }
          prepared := { prepared with cancellations := prepared.cancellations.push active.hostKey }
        let state := removeCurrent prepared.state
        let binding ← settings.interpreter.subscription source.operation
        prepared := { prepared with state := {
          state with
          nextSubscription := state.nextSubscription + 1
          subscriptions := state.subscriptions.push
            ⟨scope, key, state.nextSubscription, source, binding⟩
        } }
    | .removeSubscription _ =>
        if let some active := replacedTask then
          prepared := { prepared with cancellations := prepared.cancellations.push active.hostKey }
        prepared := { prepared with state := removeCurrent prepared.state }
  return prepared

def Effects.continueTask (settings : EffectSettings effects Scope)
    (state : Effects effects Scope Msg) (hostKey : String) (scope : Scope)
    (task : Task effects Msg)
    (resume : String → Scope → Task effects Msg → HostMsg) :
    Except String (PreparedEffects effects Scope Msg HostMsg) := do
  let some active := state.tasks.find? (fun active => active.hostKey == hostKey)
    | throw s!"Completed task {hostKey} is not active"
  unless settings.sameScope active.scope scope do
    throw s!"Completed task {hostKey} has the wrong owner"
  let state := { state with tasks := state.tasks.filter (·.hostKey != hostKey) }
  match task with
  | .pure message => return { state, ready := #[⟨scope, message⟩] }
  | .request operation next => return {
      state := { state with tasks := state.tasks.push active }
      effects := #[← effect settings hostKey active.resources scope operation next resume]
    }

def Effects.retain (state : Effects effects Scope Msg) (live : Scope → Bool) :
    Effects effects Scope Msg × Array String :=
  ({ state with
    tasks := state.tasks.filter (live ∘ ActiveTask.scope)
    subscriptions := state.subscriptions.filter (live ∘ ActiveSubscription.scope) },
   state.tasks.filter (fun active => !live active.scope) |>.map ActiveTask.hostKey)

def Effects.resourceScopes (settings : EffectSettings effects Scope)
    (state : Effects effects Scope Msg) : Array LeanWasm.Application.ResourceScope :=
  state.tasks.filterMap fun active => match active.resources with
    | .component => none
    | .task => some { key := "task:" ++ active.hostKey, parent := some (settings.scopeKey active.scope) }

def Effects.hostSubscriptions (settings : EffectSettings effects Scope) (state : Effects effects Scope Msg)
    (message : Scope → Msg → HostMsg) :
    Array (LeanWasm.Application.Subscription HostMsg) :=
  state.subscriptions.map fun active => {
    key := "subscription:" ++ toString active.instanceId
    resourceScope := some (settings.scopeKey active.scope)
    source := active.binding.source
    decode := fun source => do
      match ← active.binding.decode source with
      | .ok result => return message active.scope (active.source.success result)
      | .error error => return message active.scope (active.source.failure error)
  }

structure PresentedView (Snapshot Msg : Type) where
  generation : Nat
  snapshot : Snapshot
  bindings : BindingIndex Msg

structure Presentation (Snapshot Msg : Type) where
  bindingGeneration : Nat := 0
  acknowledgedGeneration : Nat := 0
  currentView : Option (Html Msg) := none
  currentValue : Option Codec.Value := none
  prepared : Option (PreparedView Msg) := none
  encoded : Option String := none
  presentedViews : Array (PresentedView Snapshot Msg) := #[]

def Presentation.presented (state : Presentation Snapshot Msg) (generation : Nat) :
    Except String (PresentedView Snapshot Msg) :=
  match state.presentedViews.find? (·.generation == generation) with
  | some view => pure view
  | none => throw s!"Browser binding generation {generation} is no longer available"

def Presentation.acknowledge (state : Presentation Snapshot Msg) (generation : Nat) :
    Except String (Presentation Snapshot Msg) := do
  if generation == 0 || generation > state.bindingGeneration then
    throw "The acknowledged browser view generation was not issued"
  if generation <= state.acknowledgedGeneration then return state
  return { state with
    acknowledgedGeneration := generation
    presentedViews := state.presentedViews.filter (·.generation >= generation) }

def Presentation.current (state : Presentation Snapshot Msg) : Except String (Html Msg) :=
  match state.currentView with
  | some view => pure view
  | none => throw "The current browser binding view is unavailable"

private def Presentation.retainValues (state : Presentation Snapshot Msg) (maximum : Nat)
    (snapshot : Snapshot) (view : Html Msg) (value : Codec.Value) (bindings : BindingIndex Msg)
    (changes : List ViewUpdate.Change) (prepared : Option (PreparedView Msg)) :
    Except String (Presentation Snapshot Msg) := do
  if maximum == 0 then throw "The retained browser view limit must be positive"
  let generation := state.bindingGeneration + 1
  let wire := if state.currentValue.isNone then value
    else ViewUpdate.encode state.bindingGeneration changes
  let encoded ← serializeViewValue wire
  let entry : PresentedView Snapshot Msg := { generation, snapshot, bindings }
  let views := state.presentedViews.push entry
  let overflow := views.size - maximum
  return {
    bindingGeneration := generation
    acknowledgedGeneration := state.acknowledgedGeneration
    currentView := some view
    currentValue := some value
    prepared
    encoded := some encoded
    presentedViews := (views.toList.drop overflow).toArray
  }

def Presentation.retain (state : Presentation Snapshot Msg) (maximum : Nat)
    (snapshot : Snapshot) (view : Html Msg) (value : Codec.Value) : Except String (Presentation Snapshot Msg) :=
  let changes := state.currentValue.map (ViewUpdate.between · value) |>.getD []
  state.retainValues maximum snapshot view value
    (BindingIndex.ofHandlers (compileBindingHandlers view) (bindingScopes value)) changes none

def Presentation.retainPrepared (state : Presentation Snapshot Msg) (maximum : Nat)
    (snapshot : Snapshot) (view : PreparedView Msg) (changes : List ViewUpdate.Change) :
    Except String (Presentation Snapshot Msg) :=
  state.retainValues maximum snapshot view.view view.value view.bindings changes (some view)

structure Adoption where
  generation : Nat
  source : String

private def member (fields : Array (String × LeanWasm.Json.Value)) (name : String) :
    Except String LeanWasm.Json.Value :=
  match fields.filter (·.1 == name) with
  | #[(_, value)] => pure value
  | #[] => throw s!"An activation binding requires field {name}"
  | _ => throw s!"An activation binding field {name} occurs more than once"

def decodeAdoptions (value : LeanWasm.Json.Value) : Except String (Array Adoption) := do
  let .array values := value | throw "Activation bindings must be an array"
  let mut result := #[]
  for value in values do
    let .object fields := value | throw "An activation binding must be an object"
    let .string generation ← member fields "generation"
      | throw "An activation binding generation must be text"
    let some generation := generation.toNat?
      | throw "An activation binding generation must be a natural decimal string"
    result := result.push ⟨generation, (← member fields "value").encode⟩
  return result

structure ScopedPlan (effects : EffectSig) (Scope Msg : Type) where
  scope : Scope
  plan : Plan effects Msg

structure Change (effects : EffectSig) (Scope State Msg Output : Type) where
  state : State
  plans : Array (ScopedPlan effects Scope Msg) := #[]
  outputs : Array Output := #[]

def Change.pure (state : State) : Change effects Scope State Msg Output := { state }

structure Program (effects : EffectSig) (Scope Input State Snapshot Msg Output : Type) where
  initial : Input → Except String State
  activate : State → Except String (Change effects Scope State Msg Output)
  receive : State → Input → Except String (Change effects Scope State Msg Output)
  update : State → Msg → Except String (Change effects Scope State Msg Output)
  adopt : State → Msg → Except String (Change effects Scope State Msg Output) := update
  present : State → Except String (Snapshot × Html Msg)
  viewValue : State → Html Msg → Except String Codec.Value := fun _ => encodeViewValue
  prepare : Option (State → Option (PreparedView Msg) →
    Except String (Snapshot × PreparedView Msg × List ViewUpdate.Change)) := none
  live : State → Scope → Bool
  resourceScopes : State → Array LeanWasm.Application.ResourceScope
  hostError : State → LeanWasm.Json.Value → String → Bool →
    Except String (Change effects Scope State Msg Output) := fun _ _ message _ => .error message

inductive ProgramMessage (effects : EffectSig) (Scope Input Msg : Type) where
  | activate (bindings : Array Adoption)
  | binding (generation : Nat) (source : String)
  | captured (token : Nat) (source : String)
  | hostError (owner : LeanWasm.Json.Value) (message : String)
  | receive (input : Input)
  | application (message : Msg)
  | task (hostKey : String) (scope : Scope) (value : Task effects Msg)

structure ProgramState (effects : EffectSig) (Scope State Snapshot Msg : Type) where
  value : State
  active : Bool := false
  effectState : Effects effects Scope Msg := {}
  presentation : Presentation Snapshot Msg := {}
  captures : CapturedBindings Msg := {}

def ProgramState.bindingGeneration (state : ProgramState effects Scope State Snapshot Msg) :=
  state.presentation.bindingGeneration

def ProgramState.tasks (state : ProgramState effects Scope State Snapshot Msg) := state.effectState.tasks

def ProgramState.subscriptions (state : ProgramState effects Scope State Snapshot Msg) :=
  state.effectState.subscriptions

structure ProgramSettings (effects : EffectSig) (Scope Input State Snapshot Msg Output : Type) where
  program : Program effects Scope Input State Snapshot Msg Output
  effects : EffectSettings effects Scope
  initCodec : LeanWasm.Application.Codec Input
  outputCodec : LeanWasm.Application.Codec Output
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

private def retainCaptures
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : State) (captures : CapturedBindings Msg) : CapturedBindings Msg :=
  if captures.entries.isEmpty then captures
  else
    let scopes : Std.HashSet String := (settings.program.resourceScopes state).foldl
      (fun keys scope => keys.insert scope.key) {}
    captures.retain scopes.contains

private structure Applied (effects : EffectSig) (Scope Input State Snapshot Msg Output : Type) where
  transition : LeanWasm.Application.Transition
    (ProgramState effects Scope State Snapshot Msg)
    (ProgramMessage effects Scope Input Msg) Output
  remaining : Nat

private partial def applyChangeWithFuel
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (fuel : Nat) (state : ProgramState effects Scope State Snapshot Msg)
    (change : Change effects Scope State Msg Output) : Except String
      (Applied effects Scope Input State Snapshot Msg Output) := do
  let (effectState, removed) := state.effectState.retain (settings.program.live change.state)
  let mut transition : LeanWasm.Application.Transition
      (ProgramState effects Scope State Snapshot Msg)
      (ProgramMessage effects Scope Input Msg) Output := {
    model := { state with
      value := change.state
      effectState
      captures := retainCaptures settings change.state state.captures }
    cancelEffects := removed
    outputs := change.outputs
  }
  let mut remaining := fuel
  for planned in change.plans do
    unless settings.program.live transition.model.value planned.scope do continue
    let prepared ← transition.model.effectState.preparePlan settings.effects planned.scope planned.plan
      (fun hostKey scope task => ProgramMessage.task hostKey scope task)
    transition := transition.append {
      model := { transition.model with effectState := prepared.state }
      effects := prepared.effects
      cancelEffects := prepared.cancellations
    }
    for ready in prepared.ready do
      if remaining == 0 then throw "Program immediate message limit exceeded"
      remaining := remaining - 1
      let next ← settings.program.update transition.model.value ready.value
      let applied ← applyChangeWithFuel settings remaining transition.model next
      remaining := applied.remaining
      transition := transition.append applied.transition
  return { transition, remaining }

private def applyChange
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : ProgramState effects Scope State Snapshot Msg)
    (change : Change effects Scope State Msg Output) := do
  return (← applyChangeWithFuel settings settings.maxImmediateMessages state change).transition

private def continueTask
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : ProgramState effects Scope State Snapshot Msg)
    (hostKey : String) (scope : Scope) (task : Task effects Msg) := do
  let prepared ← state.effectState.continueTask settings.effects hostKey scope task
    (fun nextKey nextScope next => ProgramMessage.task nextKey nextScope next)
  let mut transition : LeanWasm.Application.Transition
      (ProgramState effects Scope State Snapshot Msg)
      (ProgramMessage effects Scope Input Msg) Output := {
    model := { state with effectState := prepared.state }
    effects := prepared.effects
    cancelEffects := prepared.cancellations
  }
  for ready in prepared.ready do
    let next ← settings.program.update transition.model.value ready.value
    transition := transition.append (← applyChange settings transition.model next)
  return transition

private def applyBinding
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : ProgramState effects Scope State Snapshot Msg)
    (generation : Nat) (source : String) (inactive := false) := do
  let presented ← state.presentation.presented generation
  let messages ← presented.bindings.dispatch source
  let mut transition : LeanWasm.Application.Transition
      (ProgramState effects Scope State Snapshot Msg)
      (ProgramMessage effects Scope Input Msg) Output := .pure state
  for message in messages do
    let change ← if inactive then settings.program.adopt transition.model.value message
      else settings.program.update transition.model.value message
    transition := transition.append (← applyChange settings transition.model change)
  return transition

private def activate
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : ProgramState effects Scope State Snapshot Msg) (bindings : Array Adoption) :
    Except String (LeanWasm.Application.Transition
      (ProgramState effects Scope State Snapshot Msg)
      (ProgramMessage effects Scope Input Msg) Output) := do
  if state.active then throw "The program is already active"
  let mut transition : LeanWasm.Application.Transition
      (ProgramState effects Scope State Snapshot Msg)
      (ProgramMessage effects Scope Input Msg) Output := .pure state
  for binding in bindings do
    transition := transition.append
      (← applyBinding settings transition.model binding.generation binding.source true)
  let change ← settings.program.activate transition.model.value
  let activated ← applyChange settings { transition.model with active := true } change
  return transition.append activated

private def update
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : ProgramState effects Scope State Snapshot Msg) :
    ProgramMessage effects Scope Input Msg → Except String
      (LeanWasm.Application.Transition
        (ProgramState effects Scope State Snapshot Msg)
        (ProgramMessage effects Scope Input Msg) Output)
  | .activate bindings => activate settings state bindings
  | .binding generation source => do
      unless state.active do throw "The program has not been activated"
      applyBinding settings state generation source
  | .captured token source => do
      unless state.active do throw "The program has not been activated"
      let (captures, messages) ← state.captures.dispatch token source
      let mut transition : LeanWasm.Application.Transition
          (ProgramState effects Scope State Snapshot Msg)
          (ProgramMessage effects Scope Input Msg) Output := .pure {state with captures}
      for message in messages do
        transition := transition.append (← applyChange settings transition.model
          (← settings.program.update transition.model.value message))
      return transition
  | .hostError owner message => do
      applyChange settings state (← settings.program.hostError state.value owner message state.active)
  | .receive input => do
      unless state.active do throw "The program has not been activated"
      applyChange settings state (← settings.program.receive state.value input)
  | .application message => do
      unless state.active do throw "The program has not been activated"
      applyChange settings state (← settings.program.update state.value message)
  | .task hostKey scope task => do
      unless state.active do throw "The program has not been activated"
      continueTask settings state hostKey scope task

private def messageField (fields : Array (String × LeanWasm.Json.Value))
    (name : String) : Except String LeanWasm.Json.Value :=
  match fields.filter (·.1 == name) with
  | #[(_, value)] => pure value
  | #[] => throw s!"A program browser message requires field {name}"
  | _ => throw s!"A program browser message field {name} occurs more than once"

private def programMessageTextCodec (input : LeanWasm.Application.Codec Input) :
    LeanWasm.Application.Codec (ProgramMessage effects Scope Input Msg) where
  encode
    | .receive value => "{\"kind\":\"receive\",\"value\":" ++ input.encode value ++ "}"
    | .hostError owner message => (LeanWasm.Json.Value.object #[
        ("kind", .string "hostError"), ("owner", owner), ("message", .string message)]).encode
    | .activate _ | .binding _ _ | .captured _ _ | .application _ | .task _ _ _ => "null"
  decode source := do
    let .object fields ← LeanWasm.Json.Parser.parse source
      | throw "A program browser message must be an object"
    match ← messageField fields "kind" with
    | .string "activate" =>
        return .activate (← decodeAdoptions (← messageField fields "bindings"))
    | .string "binding" =>
        let .string generation ← messageField fields "generation"
          | throw "A binding generation must be a natural decimal string"
        let some generation := generation.toNat?
          | throw "A binding generation must be a natural decimal string"
        return .binding generation (← messageField fields "value").encode
    | .string "captured" =>
        let .string token ← messageField fields "token" | throw "A captured binding token must be text"
        let some token := token.toNat? | throw "A captured binding token must be a natural number"
        return .captured token (← messageField fields "value").encode
    | .string "receive" =>
        return .receive (← input.decode (← messageField fields "value").encode)
    | .string "hostError" =>
        let .string message ← messageField fields "message" | throw "A host error message must be text"
        return .hostError (← messageField fields "owner") message
    | .string kind => throw s!"Unsupported program browser message kind {kind}"
    | _ => throw "A program browser message kind must be text"

def programMessageCodec (input : LeanWasm.Application.Codec Input) :
    LeanWasm.Application.Codec (ProgramMessage effects Scope Input Msg) :=
  let text := programMessageTextCodec input
  { text with
    encodeBinary := fun message => match message with
      | .receive value => do
          let encoded ← input.encodeBinary value
          pure ("{\"kind\":\"receive\",\"value\":" ++ encoded ++ "}")
      | other => text.encodeBinary other
    decodeBinary := fun source attachments => do
      let .object fields ← LeanWasm.Json.Parser.parse source
        | throw "A program browser message must be an object"
      match ← messageField fields "kind" with
      | .string "receive" =>
          return .receive (← input.decodeBinary (← messageField fields "value").encode attachments)
      | _ => text.decodeBinary source attachments
  }

def retainProgramView
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    {HostMessage HostOutput : Type}
    (transition : LeanWasm.Application.Transition
      (ProgramState effects Scope State Snapshot Msg) HostMessage HostOutput) := do
  let presentation ← match settings.program.prepare with
    | some prepare => do
        let (snapshot, view, changes) ← prepare transition.model.value transition.model.presentation.prepared
        transition.model.presentation.retainPrepared settings.maxRetainedViews snapshot view changes
    | none => do
        let (snapshot, view) ← settings.program.present transition.model.value
        transition.model.presentation.retain settings.maxRetainedViews snapshot view
          (← settings.program.viewValue transition.model.value view)
  return { transition with model := { transition.model with presentation } }

private def control
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output)
    (state : ProgramState effects Scope State Snapshot Msg) (input : LeanWasm.Json.Value) :
    Except String (ProgramState effects Scope State Snapshot Msg × LeanWasm.Json.Value) := do
  let .object fields := input | throw "A browser control must be an object"
  let natural := fun name => do
    let .string value ← messageField fields name | throw s!"Browser control {name} must be text"
    let some result := value.toNat? | throw s!"Browser control {name} must be a natural number"
    pure result
  match ← messageField fields "kind" with
  | .string "capture" =>
      let generation ← natural "generation"
      let presented ← state.presentation.presented generation
      let .string binding ← messageField fields "binding" | throw "A captured binding must be text"
      let .bool once ← messageField fields "once" | throw "A captured binding lifetime must be boolean"
      let some (scope, handler) := presented.bindings.find? binding
        | throw "The captured binding owner is unavailable"
      let captures ← state.captures.capture settings.maxCapturedBindings (← natural "token")
        scope [handler] binding once
      let captures := retainCaptures settings state.value captures
      return ({state with captures}, .null)
  | .string "releaseCapture" =>
      return ({state with captures := state.captures.release (← natural "token")}, .null)
  | .string "presented" =>
      let presentation ← state.presentation.acknowledge (← natural "generation")
      return ({state with presentation}, .null)
  | .string "inspectCaptures" =>
      return (state, .object #[("captures", .string (toString state.captures.entries.size)),
        ("views", .string (toString state.presentation.presentedViews.size))])
  | _ => throw "Unknown browser control kind"

def programTransitionDescription
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output) :
    LeanWasm.Application.Description
      (ProgramState effects Scope State Snapshot Msg) Input
      (ProgramMessage effects Scope Input Msg) String Output where
  initCodec := settings.initCodec
  messageCodec := programMessageCodec settings.initCodec
  viewCodec := LeanWasm.Application.Codec.rawJson
  outputCodec := settings.outputCodec
  init := fun input => do
    let state ← settings.program.initial input
    pure (.pure { value := state })
  update := update settings
  view := fun state => do
    match state.presentation.encoded with
    | some value => pure value
    | none => throw "The current browser view has not been encoded"
  control := control settings
  query := fun state value => do
    let selection ← decodeImmediateSelection value.encode
    let presented ← state.presentation.presented selection.generation
    let operation ← presented.bindings.selectImmediate selection
    let source ← serializeViewValue operation
    LeanWasm.Json.Parser.parse source
  resourceScopes := fun state => settings.program.resourceScopes state.value ++
    state.effectState.resourceScopes settings.effects
  subscriptions := fun state => state.effectState.hostSubscriptions settings.effects fun _ message =>
    .application message
  maxPendingEffects := settings.maxPendingEffects
  maxResourceScopes := settings.maxResourceScopes
  maxSubscriptions := settings.maxSubscriptions
  maxRetainedBindings := settings.maxRetainedBindings
  maxOutputsPerFrame := settings.maxOutputsPerFrame
  maxInputChars := settings.maxInputChars
  maxFrameChars := settings.maxFrameChars

def programDescription
    (settings : ProgramSettings effects Scope Input State Snapshot Msg Output) :=
  let base := programTransitionDescription settings
  { base with
    init := fun input => base.init input >>= retainProgramView settings
    update := fun state message => base.update state message >>= retainProgramView settings }

def ProgramState.presented (state : ProgramState effects Scope State Snapshot Msg)
    (generation : Nat) := state.presentation.presented generation

def ProgramState.currentView (state : ProgramState effects Scope State Snapshot Msg) :=
  state.presentation.current

end Web.Wasm.Runtime
