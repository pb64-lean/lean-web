import Runtime.Tree
import Runtime.TreeComposition
import Render.Page
import Wasm.Tree

namespace Web.Wasm.TreeHydration

attribute [local instance] lexOrd

open Web.Runtime

structure ComponentCodec (Props State : Type) where
  Snapshot : Type
  codec : Codec Snapshot
  snapshot : State → Snapshot
  restore : Props → Snapshot → Except String State

def ComponentCodec.ofCodec (codec : Codec State) : ComponentCodec Props State where
  Snapshot := State
  codec := codec
  snapshot := id
  restore _ value := .ok value

abbrev ComponentCodecs (family : TreeFamily) :=
  (kind : family.Kind) → ComponentCodec (family.Props kind) (family.State kind)

def ComponentCodecs.lift (codecs : ComponentCodecs source)
    (mapping : TreeEmbedding source target) (kind : source.Kind) :
    ComponentCodec (target.Props (mapping.kind kind)) (target.State (mapping.kind kind)) where
  Snapshot := (codecs kind).Snapshot
  codec := (codecs kind).codec
  snapshot state := (codecs kind).snapshot (cast (mapping.state kind).symm state)
  restore props snapshot :=
    (codecs kind).restore (cast (mapping.props kind).symm props) snapshot |>.map (cast (mapping.state kind))

structure Settings (family : TreeFamily) (root : family.Kind) where
  identity : Render.Identity
  rootAttributes : List Html.Attribute := []
  propsCodec : Codec (family.Props root)
  components : ComponentCodecs family
  limits : Codec.Limits := {}

private def valueCodec : Codec Codec.Value := ⟨id, .ok⟩

private def childKey (key : ChildKey) : Codec.Value := .object [
  ("slot", .string key.slot), ("kind", .string key.componentType), ("key", .string key.key)]

private def readChildKey (value : Codec.Value) : Except String ChildKey := do
  let fields ← Codec.objectFields ["slot", "kind", "key"] value |>.mapError reprStr
  return ⟨← Codec.requiredField "slot" Codec.string fields |>.mapError reprStr,
    ← Codec.requiredField "kind" Codec.string fields |>.mapError reprStr,
    ← Codec.requiredField "key" Codec.string fields |>.mapError reprStr⟩

def Settings.snapshot (settings : Settings family root) (node : TreeNode family) : Codec.Value :=
  match node with
  | .node kind _ current _ children _ _ =>
      let component := settings.components kind
      .object [
        ("kind", .string (family.kindName kind)),
        ("state", component.codec.encode (component.snapshot current.state)),
        ("children", .array (children.map fun child => .object [
          ("identity", childKey (child.reference.path.getLast?.getD ⟨"", "", ""⟩)),
          ("snapshot", settings.snapshot child)]))]
termination_by sizeOf node
decreasing_by
  simp_wf
  have bound := List.sizeOf_lt_of_mem (by assumption)
  omega

private def identityKey (key : ChildKey) : String × String × String :=
  (key.slot, key.componentType, key.key)

private def readChildren (fields : List (String × Codec.Value)) :
    Except String (Std.TreeMap (String × String × String) Codec.Value) := do
  let values ← Codec.requiredField "children" (Codec.list valueCodec) fields |>.mapError reprStr
  let mut children := {}
  for value in values do
    let fields ← Codec.objectFields ["identity", "snapshot"] value |>.mapError reprStr
    let key := identityKey (← readChildKey (← Codec.requiredField "identity" valueCodec fields |>.mapError reprStr))
    if children.contains key then throw "A tree snapshot repeats a child identity"
    children := children.insert key (← Codec.requiredField "snapshot" valueCodec fields |>.mapError reprStr)
  pure children

private def restoreNode (settings : Settings family root) (program : TreeProgram family effects)
    (budget : Nat) (owners : Ownership) (kind : family.Kind) (reference : InstanceRef)
    (props : family.Props kind) (source : Codec.Value)
    (emit : family.Output kind → TreeEmission family) :
    Except String (Ownership × TreeNode family) := do
  match budget with
  | 0 => throw "Tree snapshot depth limit exceeded"
  | budget + 1 =>
    let fields ← Codec.objectFields ["kind", "state", "children"] source |>.mapError reprStr
    let name ← Codec.requiredField "kind" Codec.string fields |>.mapError reprStr
    unless name == family.kindName kind do throw "A tree snapshot has the wrong component kind"
    let component := settings.components kind
    let state ← Codec.requiredField "state" component.codec fields |>.mapError reprStr
    let state ← component.restore props state
    let presentation := (program.component kind).view props state
    let placements := presentation.placements
    TreeView.validatePlacements reference placements |>.mapError reprStr
    let saved ← readChildren fields
    unless saved.size == placements.length do throw "A tree snapshot has an unexpected number of children"
    let (owners, children) ← placements.foldlM (init := (owners, [])) fun (owners, children) placement => do
      let some source := saved[identityKey placement.identity]?
        | throw "A tree snapshot is missing a rendered child"
      let (owners, childRef) ← owners.mount reference placement.identity |>.mapError reprStr
      let childEmit := fun output => TreeEmission.parent
        (⟨kind, reference, placement.output output, .ok []⟩ : TreeMessage family)
      let (owners, child) ← restoreNode settings program budget owners placement.kind childRef
        placement.props source childEmit
      pure (owners, child :: children)
    let children := children.reverse
    let rendered ← presentation.render reference children |>.mapError reprStr
    pure (owners, .node kind reference ⟨props, state⟩ presentation children rendered emit)
termination_by budget

def Settings.restore (settings : Settings family root) (program : TreeProgram family effects)
    (budget session capacity : Nat) (props : family.Props root) (snapshot : Codec.Value) :
    Except String (TreeRuntime family effects) := do
  let (owners, node) ← restoreNode settings program budget (Ownership.init session) root
    (Ownership.root session) props snapshot (TreeEmission.external root)
  pure ⟨owners, {}, node, { capacity }⟩

def Settings.initialize (settings : Settings family root) (program : TreeProgram family effects)
    (budget session capacity : Nat) (props : family.Props root) (source : Option String) :
    Except String (TreeRuntime family effects) := do
  match source with
  | none =>
    let (runtime, _) ← TreeRuntime.initialize program budget session capacity root props |>.mapError reprStr
    pure runtime
  | some source =>
    let envelope ← Render.Envelope.decode settings.identity settings.propsCodec valueCodec source settings.limits
      |>.mapError reprStr
    let runtime ← match envelope.payload with
      | .initialize props => do
        let (runtime, _) ← TreeRuntime.initialize program budget session capacity root props |>.mapError reprStr
        pure runtime
      | .restore props snapshot => settings.restore program budget session capacity props snapshot
    unless Render.paths runtime.tree.rendered == envelope.paths do
      throw "A restored tree has different hydration paths"
    pure runtime

def Settings.envelope (settings : Settings family root) (runtime : TreeRuntime family effects) :
    Except String (Render.Envelope (family.Props root) Codec.Value) := do
  match runtime.tree with
  | .node kind _ current _ _ _ _ =>
    if same : kind = root then
      pure {
        identity := settings.identity
        payload := .restore (same ▸ current.props) (settings.snapshot runtime.tree)
        paths := Render.paths runtime.tree.rendered
        bindings := some (← Tree.viewValue runtime runtime.tree.rendered)
      }
    else throw "The tree root has the wrong component kind"

def Settings.encode (settings : Settings family root) (runtime : TreeRuntime family effects) :
    Except String String := do
  let envelope ← settings.envelope runtime
  envelope.encode settings.propsCodec valueCodec settings.limits true |>.mapError reprStr

def Settings.body (settings : Settings family root) (runtime : TreeRuntime family effects) :
    Except String Render.Document.BodyItem := do
  let envelope ← settings.envelope runtime
  let value := (Render.Envelope.codec settings.propsCodec valueCodec).encode envelope
  let _ ← Codec.serialize value settings.limits true |>.mapError reprStr
  pure (.hydrated settings.identity (runtime.tree.rendered.map fun _ => ()) value settings.rootAttributes settings.limits)

end Web.Wasm.TreeHydration
