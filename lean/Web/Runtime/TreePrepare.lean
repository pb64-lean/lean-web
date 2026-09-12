import Runtime.TreeView

namespace Web.Runtime

def ChildPlacement.matches (parentRef : InstanceRef)
    (placement : ChildPlacement family parent) (node : TreeNode family) : Bool :=
  node.reference.path == parentRef.path ++ [placement.identity] &&
    decide (node.kind = placement.kind)

def prepareTreeNode (program : TreeProgram family effects) (budget : Nat)
    (owners : Ownership) (kind : family.Kind) (reference : InstanceRef)
    (current : ComponentState (family.Props kind) (family.State kind))
    (oldChildren : List (TreeNode family)) (plan : Plan effects (family.Msg kind))
    (outputs : List (family.Output kind)) (emit : family.Output kind → TreeEmission family) :
    Except TreeError (TreePrepared family effects) := do
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    unless owners.isLive reference do throw (.missingOwner reference)
    match plan.validate with
    | .error error => throw (.invalidPlan reference error)
    | .ok () => pure ()
    let presentation := (program.component kind).view current.props current.state
    let placements := presentation.placements
    TreeView.validatePlacements reference placements
    let removed := oldChildren.filter fun child =>
      !(placements.any fun placement => placement.matches reference child)
    let (owners, cleanup) := removed.foldl (init := (owners, [])) fun (owners, cleanup) node =>
      let (owners, released) := owners.dispose node.reference
      (owners, cleanup ++ released)
    let initialChanges : TreeChanges family effects :=
      ⟨cleanup, [⟨reference, plan.map fun message => ⟨kind, reference, message⟩⟩], outputs.map emit⟩
    let (owners, children, changes) ← placements.foldlM
      (init := (owners, [], initialChanges)) fun (owners, children, changes) placement => do
        let childKind := placement.kind
        let component := program.component childKind
        let childEmit := fun output =>
          TreeEmission.parent (⟨kind, reference, placement.output output⟩ : TreeMessage family)
        let prepared ← match oldChildren.find? (placement.matches reference) with
          | some (.node oldKind childRef childCurrent _ descendants _ _) =>
            if same : oldKind = childKind then
              let retained : ComponentState (family.Props childKind) (family.State childKind) :=
                same ▸ childCurrent
              let next := component.receive retained.props placement.props retained.state
              prepareTreeNode program budget owners childKind childRef
                ⟨placement.props, next.state⟩ descendants next.plan next.outputs childEmit
            else throw (.wrongKind childRef)
          | none => do
            let (owners, childRef) ← (owners.mount reference placement.identity).mapError TreeError.ownership
            let state := component.init placement.props
            prepareTreeNode program budget owners childKind childRef ⟨placement.props, state⟩ []
              (component.activate placement.props state) [] childEmit
        pure (prepared.owners, children ++ [prepared.tree], changes.append prepared.changes)
    let rendered ← presentation.render reference children
    pure ⟨owners, .node kind reference current presentation children rendered emit, changes⟩
termination_by budget

def prepareTreeMount (program : TreeProgram family effects) (budget session : Nat)
    (kind : family.Kind) (props : family.Props kind) :
    Except TreeError (TreePrepared family effects) :=
  let component := program.component kind
  let state := component.init props
  prepareTreeNode program budget (Ownership.init session) kind (Ownership.root session)
    ⟨props, state⟩ [] (component.activate props state) [] (TreeEmission.external kind)

def prepareTreeInput (program : TreeProgram family effects) (budget : Nat)
    (owners : Ownership) (node : TreeNode family) (input : TreeInput family) :
    Except TreeError (TreePrepared family effects) := do
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    match node with
    | .node kind reference current presentation children _ emit =>
      if reference == input.target then
        if same : input.kind = kind then
          let typedInput : ComponentInput (family.Props kind) (family.Msg kind) := same ▸ input.value
          let next := (program.component kind).transition current typedInput
          prepareTreeNode program (budget + 1) owners kind reference next.state children
            next.plan next.outputs emit
        else throw (.wrongKind reference)
      else
        let (owners, children, changes, found) ← children.foldlM
          (init := (owners, [], ({} : TreeChanges family effects), false))
          fun (owners, nextChildren, changes, found) child => do
            if pathContains child.reference.path input.target.path then
              let prepared ← prepareTreeInput program budget owners child input
              pure (prepared.owners, nextChildren ++ [prepared.tree],
                changes.append prepared.changes, true)
            else pure (owners, nextChildren ++ [child], changes, found)
        unless found do throw (.missingOwner input.target)
        let rendered ← presentation.render reference children
        pure ⟨owners, .node kind reference current presentation children rendered emit, changes⟩
termination_by budget

end Web.Runtime
