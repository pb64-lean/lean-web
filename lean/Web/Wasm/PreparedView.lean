import Html.Layer
import Runtime.Tree
import Wasm.BindingIndex
import Wasm.ViewUpdate

namespace Web.Wasm

private structure ViewOwner where
  key : String
  version : Nat
  value : Codec.Value
  reference : Runtime.InstanceRef

private def ownerValue (owner : Runtime.InstanceRef) : Codec.Value :=
  .object [
    ("session", .string (toString owner.session)),
    ("generation", .string (toString owner.generation)),
    ("path", .array (owner.path.map fun key => .object [
      ("slot", .string key.slot), ("componentType", .string key.componentType),
      ("key", .string key.key)]))]

private def viewOwner (owners : Runtime.Ownership) (reference : Runtime.InstanceRef) : Option ViewOwner := do
  let scope ← owners.scope? reference
  return ⟨"component:" ++ toString reference.session ++ ":" ++ toString reference.generation,
    scope.renderVersion, ownerValue reference, reference⟩

private def placementPaths (path : String) (view : Runtime.TreeView family kind) : List String :=
  match view with
  | .html _ => []
  | .child _ => [path]
  | .located _ content => placementPaths (bindingChildPath path 0) content
  | .keyed _ children => (children.attach.mapIdx fun index child =>
      placementPaths (bindingChildPath path index) child.val.2).flatten
  | .fragment children | .element _ _ _ _ children => (children.attach.mapIdx fun index child =>
      placementPaths (bindingChildPath path index) child.val).flatten
  | .form _ _ children => (children.attach.mapIdx fun index child =>
      placementPaths (bindingChildPath (bindingChildPath path 0) index) child.val).flatten
termination_by sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem child.property
      first
      | omega
      | rcases child with ⟨⟨key, content⟩, member⟩
        simp_all only [Prod.mk.sizeOf_spec]
        omega

private inductive ViewOrigin where
  | node (reference : Runtime.InstanceRef) (children : String → List (String × ViewOrigin))

private def ViewOrigin.reference : ViewOrigin → Runtime.InstanceRef
  | .node reference _ => reference

private def ViewOrigin.children (path : String) : ViewOrigin → Std.HashMap String ViewOrigin
  | .node _ children => Std.HashMap.ofList (children path)

private def treeOrigin : Runtime.TreeNode family → ViewOrigin
  | .node _ reference _ presentation children _ _ =>
      .node reference fun path => (placementPaths path presentation).zip (children.map treeOrigin)
termination_by node => sizeOf node

inductive PreparedView (Msg : Type) where
  | private node (stamp : Option (Runtime.InstanceRef × Nat)) (path : String) (view : Html Msg)
      (value header : Codec.Value) (bindings : BindingIndex Msg)
      (children : List (PreparedView Msg))

namespace PreparedView

def view : PreparedView Msg → Html Msg | .node _ _ view _ _ _ _ => view
def value : PreparedView Msg → Codec.Value | .node _ _ _ value _ _ _ => value
def header : PreparedView Msg → Codec.Value | .node _ _ _ _ header _ _ => header
def bindings : PreparedView Msg → BindingIndex Msg | .node _ _ _ _ _ bindings _ => bindings
def children : PreparedView Msg → List (PreparedView Msg) | .node _ _ _ _ _ _ children => children

private def sameStamp (stamp : Option (Runtime.InstanceRef × Nat)) (path : String) : PreparedView Msg → Bool
  | .node oldStamp oldPath _ _ _ _ _ => stamp.isSome && stamp == oldStamp && path == oldPath

private def childPaths (view : Html Msg) : List (List ViewUpdate.Segment) :=
  match view with
  | .element _ _ _ _ children | .fragment children =>
      children.mapIdx fun index _ => [.field "children", .index index]
  | .conditional _ active _ _ => [[.field (if active then "whenTrue" else "whenFalse")]]
  | .keyed _ children => children.mapIdx fun index _ => [.field "children", .index index, .field "view"]
  | .component _ _ | .located _ _ => [[.field "view"]]
  | .control _ _ | .form _ _ => [[]]
  | _ => []

private def pathPrefix (head path : List ViewUpdate.Segment) : Bool :=
  match head, path with
  | [], _ => true
  | _ :: _, [] => false
  | a :: more, b :: rest => a == b && pathPrefix more rest

private def differences (before : Option (PreparedView Msg)) (view : Html Msg)
    (value header : Codec.Value) (childChanges : List (List ViewUpdate.Change)) : List ViewUpdate.Change :=
  match before with
  | none => [⟨[], value⟩]
  | some before => Id.run do
      let paths := childPaths view
      if paths != childPaths before.view then return [⟨[], value⟩]
      let own := ViewUpdate.between before.header header
      if own.any (fun change => paths.any (pathPrefix change.path)) then return [⟨[], value⟩]
      let nested := paths.zip childChanges
      if nested.any (fun (path, changes) => path.isEmpty && changes.any (·.path.isEmpty)) then
        return [⟨[], value⟩]
      return own ++ nested.flatMap fun (path, changes) =>
        changes.map fun change => { change with path := path ++ change.path }

private def annotate (owner : Option ViewOwner) (root component : Bool) (value : Codec.Value) : Codec.Value :=
  match owner, value with
  | some owner, .object fields =>
      if component || (root && !fields.any (·.1 == "owner")) then
        .object (("owner", owner.value) :: fields)
      else value
  | _, _ => value

private def unchangedChild (owners : Runtime.Ownership) (origin : ViewOrigin)
    (path : String) (previous : PreparedView Msg) : Bool :=
  match previous with
  | .node (some (reference, version)) oldPath _ _ _ _ _ =>
      if oldPath != path || reference != origin.reference then false
      else match owners.scope? reference with
        | some scope => scope.renderVersion == version
        | none => false
  | _ => false

private def prepareAt (owners : Option Runtime.Ownership) (origins : Std.HashMap String ViewOrigin)
    (map : α → Msg) (path : String)
    (inherited : Option ViewOwner) (root : Bool)
    (previous : Option (PreparedView Msg)) (source : Html α) :
    Except String (PreparedView Msg × List ViewUpdate.Change) := do
  let origin := match source with | .component _ _ => origins[path]? | _ => none
  if let some origin := origin then
    if let some owners := owners then
      if let some previous := previous then
        if unchangedChild owners origin path previous then return (previous, [])
  let (owner, selected) := match source, inherited with
    | .component boundary _, some inherited =>
        let selected := do
          let owners ← owners
          let reference ← owners.child? inherited.reference
            ⟨boundary.slot, boundary.componentType, boundary.key⟩
          viewOwner owners reference
        (selected.orElse (fun _ => some inherited), selected)
    | _, inherited => (inherited, none)
  let stamp := (if root then inherited else if origin.isSome then selected else none).map
    fun owner => (owner.reference, owner.version)
  if let some previous := previous then
    if previous.sameStamp stamp path then return (previous, [])
  let errors := source.validateLayer
  if let issue :: _ := errors then throw s!"Invalid semantic view: {repr issue}"
  let oldChildren := (previous.map PreparedView.children |>.getD []).toArray
  let origins := match origin with
    | some origin => origin.children (bindingChildPath path 0)
    | none => origins
  let prepared ← source.renderChildren.attach.mapIdxM fun index child =>
    prepareAt owners origins map (bindingChildPath path index) owner false oldChildren[index]? child.val
  let children := prepared.map Prod.fst
  let view := source.mapLayer map (children.map PreparedView.view)
  let component := match source with | .component _ _ => true | _ => false
  let value := annotate owner root component (← encodeViewLayer path (children.map PreparedView.value) view)
  let headerChildren := children.map fun _ => match source with
    | .control _ _ | .form _ _ => Codec.Value.object []
    | _ => .null
  let header := annotate owner root component (← encodeViewLayer path headerChildren view)
  let bindings := BindingIndex.layer (owner.map ViewOwner.key |>.getD "component:root")
    (ownBindingHandlers path view) (children.map PreparedView.bindings).toArray
  let changes := differences previous view value header (prepared.map Prod.snd)
  return (.node stamp path view value header bindings children, changes)
termination_by sizeOf source
decreasing_by
  exact Html.renderChildren_size_lt source child.val child.property

def prepare (map : α → Msg) (source : Html α)
    (previous : Option (PreparedView Msg) := none) :
    Except String (PreparedView Msg × List ViewUpdate.Change) :=
  prepareAt none {} map "root" none true previous source

def prepareTree (runtime : Runtime.TreeRuntime family effects)
    (previous : Option (PreparedView (Runtime.TreeInput family)) := none) :
    Except String (PreparedView (Runtime.TreeInput family) × List ViewUpdate.Change) :=
  prepareAt (some runtime.owners) ((treeOrigin runtime.tree).children "root") Runtime.TreeMessage.input "root"
    (viewOwner runtime.owners runtime.tree.reference) true previous runtime.tree.rendered

end PreparedView
end Web.Wasm
