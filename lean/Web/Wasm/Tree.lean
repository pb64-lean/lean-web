import Runtime.Tree
import Wasm.Runtime

namespace Web.Wasm.Tree

open Web.Runtime

structure Snapshot (family : TreeFamily) (root : family.Kind) extends
    ComponentState (family.Props root) (family.State root) where
  owner : InstanceRef

abbrev Message (family : TreeFamily) (effects : EffectSig) (Input : Type)
    (_root : family.Kind) :=
  Wasm.Runtime.ProgramMessage effects InstanceRef Input (TreeInput family)

abbrev State (family : TreeFamily) (effects : EffectSig) (_Input : Type)
    (root : family.Kind) :=
  Wasm.Runtime.ProgramState effects InstanceRef (TreeRuntime family effects)
    (Snapshot family root) (TreeInput family)

structure Settings (family : TreeFamily) (effects : EffectSig) (Input : Type)
    (root : family.Kind) where
  program : TreeProgram family effects
  interpreter : EffectInterpreter effects
  input : Input → family.Props root
  resolveInput : Input → Except String (family.Props root) := fun value => .ok (input value)
  initCodec : LeanWasm.Application.Codec Input
  outputCodec : LeanWasm.Application.Codec (family.Output root)
  session : Nat := 1
  maxDepth : Nat := 128
  maxQueuedMessages : Nat := 4096
  initial : Input → family.Props root → Except String (TreeRuntime family effects) :=
    fun _ props => do
      let (runtime, _) ← TreeRuntime.initialize program maxDepth session maxQueuedMessages root props
        |>.mapError reprStr
      pure runtime
  maxPendingEffects : Nat := 1024
  maxResourceScopes : Nat := 4096
  maxSubscriptions : Nat := 4096
  maxRetainedBindings : Nat := 16384
  maxOutputsPerFrame : Nat := 1024
  maxImmediateMessages : Nat := 4096
  maxRetainedViews : Nat := 1025
  maxCapturedBindings : Nat := 1024
  maxInputChars : Nat := 16 * 1024 * 1024
  maxFrameChars : Nat := 16 * 1024 * 1024

def rootState (root : family.Kind) (node : TreeNode family) :
    Except String (Snapshot family root) :=
  match node with
  | .node kind _ current _ _ _ _ =>
      if same : kind = root then pure { toComponentState := same ▸ current, owner := node.reference }
      else throw "The tree root has an unexpected component kind"

private def externalOutput (root : family.Kind) : TreeEmission family →
    Except String (family.Output root)
  | .parent _ => throw "A parent tree message escaped the dispatch queue"
  | .external kind value =>
      if same : kind = root then pure (same ▸ value)
      else throw "A non-root tree output escaped the component boundary"

private def addPhases (root : family.Kind) (runtime : TreeRuntime family effects)
    (phases : TreePhases family effects)
    (change : Wasm.Runtime.Change effects InstanceRef (TreeRuntime family effects)
      (TreeInput family) (family.Output root)) : Except String
      (Wasm.Runtime.Change effects InstanceRef (TreeRuntime family effects)
        (TreeInput family) (family.Output root)) := do
  let mut outputs := change.outputs
  for output in phases.externalOutputs do
    outputs := outputs.push (← externalOutput root output)
  return {
    state := runtime
    plans := change.plans ++ phases.beforeDom.toArray.map fun planned =>
      ⟨planned.owner, planned.plan.map TreeMessage.input⟩
    outputs
  }

private partial def drainWithFuel (settings : Settings family effects Input root)
    (fuel : Nat) (inactive : Bool) (runtime : TreeRuntime family effects)
    (change : Wasm.Runtime.Change effects InstanceRef (TreeRuntime family effects)
      (TreeInput family) (family.Output root)) : Except String
      (Wasm.Runtime.Change effects InstanceRef (TreeRuntime family effects)
        (TreeInput family) (family.Output root)) :=
  let advance := if inactive then runtime.stepInactive settings.program settings.maxDepth
    else runtime.step settings.program settings.maxDepth
  match advance.progress with
  | .idle => pure { change with state := advance.runtime }
  | .failed error => throw (reprStr error)
  | .ignored | .committed => do
      if fuel == 0 then throw "Tree message limit exceeded"
      let change ← addPhases root advance.runtime advance.phases change
      drainWithFuel settings (fuel - 1) inactive advance.runtime change

def drain (settings : Settings family effects Input root) (inactive : Bool)
    (runtime : TreeRuntime family effects) :=
  drainWithFuel settings settings.maxImmediateMessages inactive runtime (.pure runtime)

private def activate (settings : Settings family effects Input root)
    (runtime : TreeRuntime family effects) := do
  let (runtime, phases) ← runtime.activate settings.program settings.maxDepth |>.mapError reprStr
  let change ← addPhases root runtime phases (.pure runtime)
  drainWithFuel settings settings.maxImmediateMessages false runtime change

private def receive (settings : Settings family effects Input root)
    (runtime : TreeRuntime family effects) (input : Input) := do
  let props ← settings.resolveInput input
  drain settings false <| runtime.enqueue
    ⟨root, runtime.tree.reference, .props props, none, .ok []⟩

private def receiveInactive (settings : Settings family effects Input root)
    (runtime : TreeRuntime family effects) (input : TreeInput family) :=
  drain settings true (runtime.enqueue input)

private def update (settings : Settings family effects Input root)
    (runtime : TreeRuntime family effects) (input : TreeInput family) :=
  drain settings false (runtime.enqueue input)

private def present (root : family.Kind) (runtime : TreeRuntime family effects) := do
  let snapshot ← rootState root runtime.tree
  pure (snapshot, runtime.tree.rendered.map TreeMessage.input)

private def ownerValue (owner : InstanceRef) : Codec.Value :=
  .object [
    ("session", .string (toString owner.session)),
    ("generation", .string (toString owner.generation)),
    ("path", .array (owner.path.map fun key => .object [
      ("slot", .string key.slot), ("componentType", .string key.componentType),
      ("key", .string key.key)]))]

private def decodeOwner (value : LeanWasm.Json.Value) : Except String InstanceRef := do
  let value ← Codec.parse value.encode |>.mapError reprStr
  let fields ← Codec.objectFields ["session", "generation", "path"] value |>.mapError reprStr
  let child : Codec ChildKey := {
    encode := fun key => .object [("slot", .string key.slot), ("componentType", .string key.componentType),
      ("key", .string key.key)]
    decode := fun value => do
      let fields ← Codec.objectFields ["slot", "componentType", "key"] value
      return ⟨← Codec.requiredField "slot" Codec.string fields,
        ← Codec.requiredField "componentType" Codec.string fields,
        ← Codec.requiredField "key" Codec.string fields⟩
  }
  return ⟨← Codec.requiredField "session" Codec.natString fields |>.mapError reprStr,
    ← Codec.requiredField "generation" Codec.natString fields |>.mapError reprStr,
    ← Codec.requiredField "path" (Codec.list child) fields |>.mapError reprStr⟩

private def hostError (settings : Settings family effects Input root)
    (runtime : TreeRuntime family effects) (owner : LeanWasm.Json.Value) (message : String)
    (active : Bool) := do
  let target ← decodeOwner owner
  let advance := runtime.recover settings.program settings.maxDepth target (.host target message) active
  match advance.progress with
  | .failed error => throw (reprStr error)
  | _ =>
    let change ← addPhases root advance.runtime advance.phases (.pure advance.runtime)
    drainWithFuel settings settings.maxImmediateMessages (!active) advance.runtime change

private def textField (fields : List (String × Codec.Value)) (name : String) : Option String := do
  let (_, .string value) ← fields.find? (·.1 == name) | none
  pure value

private partial def addOwners (owners : Ownership) (owner : InstanceRef) : Codec.Value → Codec.Value
  | .object fields =>
      let component := textField fields "kind" == some "component"
      let child := if component then do
        let slot ← textField fields "slot"
        let componentType ← textField fields "componentType"
        let key ← textField fields "key"
        owners.child? owner ⟨slot, componentType, key⟩
      else none
      let current := child.getD owner
      let keyed := textField fields "kind" == some "keyed"
      let fields := fields.map fun (name, value) => (name, match name, value with
        | "children", .array children => .array (children.map fun child =>
            if keyed then match child with
              | .object fields => .object (fields.map fun (name, value) =>
                  (name, if name == "view" then addOwners owners current value else value))
              | other => other
            else addOwners owners current child)
        | "view", value | "whenTrue", value | "whenFalse", value => addOwners owners current value
        | _, value => value)
      .object (if component then ("owner", ownerValue current) :: fields else fields)
  | value => value

def viewValue (runtime : TreeRuntime family effects) (view : Html Msg) : Except String Codec.Value := do
  let .object fields := addOwners runtime.owners runtime.tree.reference (← encodeViewValue view)
    | throw "The root tree view must be an object"
  pure (.object (if fields.any (·.1 == "owner") then fields
    else ("owner", ownerValue runtime.tree.reference) :: fields))

def encodeView (runtime : TreeRuntime family effects) (view : Html Msg) : Except String String := do
  serializeViewValue (← viewValue runtime view)

def resourceScopeKey (owner : InstanceRef) : String :=
  "component:" ++ toString owner.session ++ ":" ++ toString owner.generation

private def resourceScopes (node : TreeNode family) (parent : Option String := none) :
    Array LeanWasm.Application.ResourceScope :=
  match node with
  | .node _ reference _ _ children _ _ =>
      let key := resourceScopeKey reference
      #[{ key, parent }] ++ (children.flatMap fun child => (resourceScopes child (some key)).toList).toArray
termination_by sizeOf node
decreasing_by
  simp_wf
  have bound := List.sizeOf_lt_of_mem (by assumption)
  omega

private def prepare (root : family.Kind) (runtime : TreeRuntime family effects)
    (previous : Option (PreparedView (TreeInput family))) := do
  let snapshot ← rootState root runtime.tree
  let (view, changes) ← PreparedView.prepareTree runtime previous
  return (snapshot, view, changes)

def program (settings : Settings family effects Input root) :
    Wasm.Runtime.Program effects InstanceRef Input (TreeRuntime family effects)
      (Snapshot family root)
      (TreeInput family) (family.Output root) where
  initial := fun input => do
    let props ← settings.resolveInput input
    settings.initial input props
  activate := activate settings
  receive := receive settings
  update := update settings
  adopt := receiveInactive settings
  present := present root
  viewValue := viewValue
  prepare := some (prepare root)
  live := fun runtime owner => runtime.owners.isLive owner
  resourceScopes := fun runtime => resourceScopes runtime.tree
  hostError := hostError settings

def programSettings (settings : Settings family effects Input root) :
    Wasm.Runtime.ProgramSettings effects InstanceRef Input (TreeRuntime family effects)
      (Snapshot family root)
      (TreeInput family) (family.Output root) where
  program := program settings
  effects := {
    interpreter := settings.interpreter
    sameScope := fun left right => left == right
    scopeKey := resourceScopeKey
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

def transitionDescription (settings : Settings family effects Input root) :
    LeanWasm.Application.Description (State family effects Input root) Input
      (Message family effects Input root) String (family.Output root) :=
  Wasm.Runtime.programTransitionDescription (programSettings settings)

def description (settings : Settings family effects Input root) :
    LeanWasm.Application.Description (State family effects Input root) Input
      (Message family effects Input root) String (family.Output root) :=
  Wasm.Runtime.programDescription (programSettings settings)

def retainPresentedView (settings : Settings family effects Input root)
    {HostMessage HostOutput : Type}
    (transition : LeanWasm.Application.Transition (State family effects Input root)
      HostMessage HostOutput) :=
  Wasm.Runtime.retainProgramView (programSettings settings) transition

def presentedView (state : State family effects Input root) (generation : Nat) :=
  state.presented generation

def currentRoot (state : State family effects Input root) :=
  rootState root state.value.tree

end Web.Wasm.Tree
