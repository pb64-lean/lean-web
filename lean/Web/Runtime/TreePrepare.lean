import Runtime.TreeView
import Std.Data.TreeMap.Basic

namespace Web.Runtime

attribute [local instance] lexOrd

private def referenceKey (owner : InstanceRef) : List (String × String × String) :=
  owner.path.map fun child => (child.slot, child.componentType, child.key)

private def nodeKey (node : TreeNode family) : List (String × String × String) × String :=
  (referenceKey node.reference, family.kindName node.kind)

private def placementKey (parent : InstanceRef) (placement : ChildPlacement family kind) :
    List (String × String × String) × String :=
  (referenceKey { parent with path := parent.path ++ [placement.identity] }, family.kindName placement.kind)

private def reverseChanges (changes : TreeChanges family effects) : TreeChanges family effects :=
  ⟨changes.cleanup.reverse, changes.plans.reverse, changes.outputs.reverse⟩

private def accumulateChanges (reversed next : TreeChanges family effects) : TreeChanges family effects :=
  ⟨next.cleanup.reverseAux reversed.cleanup, next.plans.reverseAux reversed.plans,
    next.outputs.reverseAux reversed.outputs⟩

def ChildPlacement.matches (parentRef : InstanceRef)
    (placement : ChildPlacement family parent) (node : TreeNode family) : Bool :=
  node.reference.path == parentRef.path ++ [placement.identity] &&
    decide (node.kind = placement.kind)

mutual

private def prepareTreeNodeWith (program : TreeProgram family effects) (activateNew : Bool)
    (budget : Nat)
    (owners : Ownership) (kind : family.Kind) (reference : InstanceRef)
    (current : ComponentState (family.Props kind) (family.State kind))
    (oldChildren : List (TreeNode family)) (plan : Plan effects (family.Msg kind))
    (outputs : List (family.Output kind)) (emit : family.Output kind → TreeEmission family)
    (allowRecovery : Bool := true) :
    Except TreeError (TreePrepared family effects) := do
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    let prepare (current : ComponentState (family.Props kind) (family.State kind))
        (plan : Plan effects (family.Msg kind)) (outputs : List (family.Output kind)) :
        Except TreeError (TreePrepared family effects) := do
      unless owners.isLive reference do throw (.missingOwner reference)
      match plan.validate with
      | .error error => throw (.invalidPlan reference error)
      | .ok () => pure ()
      let presentation := (program.component kind).view current.props current.state
      let placements := presentation.placements
      TreeView.validatePlacements reference placements
      let childIndex := oldChildren.foldr (fun child index => index.insert (nodeKey child) child)
        ({} : Std.TreeMap (List (String × String × String) × String) (TreeNode family))
      let retainedKeys := placements.foldl (fun index placement => index.insert (placementKey reference placement) ())
        ({} : Std.TreeMap (List (String × String × String) × String) Unit)
      let removed := oldChildren.filter fun child => !retainedKeys.contains (nodeKey child)
      let (owners, cleanup) := removed.foldl (init := (owners, [])) fun (owners, cleanup) node =>
        let (owners, released) := owners.dispose node.reference
        (owners, released.reverseAux cleanup)
      let initialChanges : TreeChanges family effects :=
        ⟨cleanup, [⟨reference, plan.map fun message => ⟨kind, reference, message, .ok []⟩⟩], (outputs.map emit).reverse⟩
      let (owners, children, changes) ← placements.foldlM
        (init := (owners, [], initialChanges)) fun (owners, children, changes) placement => do
          let childKind := placement.kind
          let component := program.component childKind
          let childEmit := fun output =>
            TreeEmission.parent (⟨kind, reference, placement.output output, .ok []⟩ : TreeMessage family)
          let prepared ← match childIndex[placementKey reference placement]? with
            | some (.node oldKind childRef childCurrent childPresentation descendants cached _) =>
              if same : oldKind = childKind then
                let retained : ComponentState (family.Props childKind) (family.State childKind) :=
                  same ▸ childCurrent
                if program.reuse childKind retained.props placement.props then
                  refreshTreeNodeWith program activateNew budget owners
                    (.node childKind childRef ⟨placement.props, retained.state⟩
                      (same ▸ childPresentation) descendants cached childEmit)
                else
                  let next := component.receive retained.props placement.props retained.state
                  prepareTreeNodeWith program activateNew budget owners childKind childRef
                    ⟨placement.props, next.state⟩ descendants next.plan next.outputs childEmit
              else throw (.wrongKind childRef)
            | none => do
              let (owners, childRef) ← (owners.mount reference placement.identity).mapError TreeError.ownership
              let state := component.init placement.props
              prepareTreeNodeWith program activateNew budget owners childKind childRef
                ⟨placement.props, state⟩ []
                (if activateNew then component.activate placement.props state else .empty) [] childEmit
          pure (prepared.owners, prepared.tree :: children, accumulateChanges changes prepared.changes)
      let children := children.reverse
      let rendered ← presentation.render reference children
      let owners := owners.rendered reference
      pure ⟨owners, .node kind reference current presentation children rendered emit, reverseChanges changes⟩
    match prepare current plan outputs with
    | .ok result => pure result
    | .error error =>
      if !allowRecovery then throw error
      match program.recover kind current.props current.state error with
      | none => throw error
      | some recovered => prepare ⟨current.props, recovered.state⟩ recovered.plan recovered.outputs

termination_by (budget, 0)

private def refreshTreeNodeWith (program : TreeProgram family effects) (activateNew : Bool)
    (budget : Nat) (owners : Ownership) (node : TreeNode family) :
    Except TreeError (TreePrepared family effects) := do
  unless (owners.scope? node.reference).any (·.needsRender) do
    return ⟨owners, node, {}⟩
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    match node with
    | .node kind reference current presentation children _ emit =>
      let refreshed : Except TreeError (TreePrepared family effects) := do
        let (owners, reversed, changes) ← children.foldlM
          (init := (owners, [], ({} : TreeChanges family effects)))
          fun (owners, reversed, changes) child => do
            let next ← refreshTreeNodeWith program activateNew budget owners child
            pure (next.owners, next.tree :: reversed, accumulateChanges changes next.changes)
        let children := reversed.reverse
        let rendered ← presentation.render reference children
        return ⟨owners.rendered reference,
          .node kind reference current presentation children rendered emit, reverseChanges changes⟩
      match refreshed with
      | .ok next => return next
      | .error error =>
        let some recovered := program.recover kind current.props current.state error | throw error
        prepareTreeNodeWith program activateNew (budget + 1) owners kind reference
          ⟨current.props, recovered.state⟩ children recovered.plan recovered.outputs emit false
termination_by (budget, 1)

end

def prepareTreeNode (program : TreeProgram family effects) (budget : Nat)
    (owners : Ownership) (kind : family.Kind) (reference : InstanceRef)
    (current : ComponentState (family.Props kind) (family.State kind))
    (oldChildren : List (TreeNode family)) (plan : Plan effects (family.Msg kind))
    (outputs : List (family.Output kind)) (emit : family.Output kind → TreeEmission family) :
    Except TreeError (TreePrepared family effects) :=
  prepareTreeNodeWith program true budget owners kind reference current oldChildren plan outputs emit

def prepareTreeMount (program : TreeProgram family effects) (budget session : Nat)
    (kind : family.Kind) (props : family.Props kind) :
    Except TreeError (TreePrepared family effects) :=
  let component := program.component kind
  let state := component.init props
  prepareTreeNodeWith program true budget (Ownership.init session) kind (Ownership.root session)
    ⟨props, state⟩ [] (component.activate props state) [] (TreeEmission.external kind)

def prepareTreeInitialize (program : TreeProgram family effects) (budget session : Nat)
    (kind : family.Kind) (props : family.Props kind) :
    Except TreeError (TreePrepared family effects) :=
  let component := program.component kind
  let state := component.init props
  prepareTreeNodeWith program false budget (Ownership.init session) kind (Ownership.root session)
    ⟨props, state⟩ [] .empty [] (TreeEmission.external kind)

private def prepareTreeInputWith (program : TreeProgram family effects) (activateNew renderAncestors : Bool)
    (budget : Nat)
    (owners : Ownership) (node : TreeNode family) (input : TreeInput family) :
    Except TreeError (TreePrepared family effects) := do
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    match node with
    | .node kind reference current presentation children cached emit =>
      if reference == input.target then
        if same : input.kind = kind then
          let typedInput : ComponentInput (family.Props kind) (family.Msg kind) := same ▸ input.value
          let next := (program.component kind).transition current typedInput
          prepareTreeNodeWith program activateNew (budget + 1) owners kind reference next.state children
            next.plan next.outputs emit
        else throw (.wrongKind reference)
      else
        let prepare : Except TreeError (TreePrepared family effects) := do
          let (owners, children, changes, found) ← children.foldlM
            (init := (owners, [], ({} : TreeChanges family effects), false))
            fun (owners, nextChildren, changes, found) child => do
              if pathContains child.reference.path input.target.path then
                let prepared ← prepareTreeInputWith program activateNew renderAncestors budget owners child input
                pure (prepared.owners, prepared.tree :: nextChildren,
                  accumulateChanges changes prepared.changes, true)
              else pure (owners, child :: nextChildren, changes, found)
          unless found do throw (.missingOwner input.target)
          let children := children.reverse
          let rendered ← if renderAncestors then presentation.render reference children else pure cached
          let owners := if renderAncestors then owners.rendered reference else owners.deferRender reference
          pure ⟨owners, .node kind reference current presentation children rendered emit, reverseChanges changes⟩
        match prepare with
        | .ok prepared => pure prepared
        | .error error =>
          match program.recover kind current.props current.state error with
          | none => throw error
          | some recovered =>
            prepareTreeNodeWith program activateNew (budget + 1) owners kind reference
              ⟨current.props, recovered.state⟩ children recovered.plan recovered.outputs emit false

termination_by budget

def prepareTreeRecovery (program : TreeProgram family effects) (activateNew : Bool)
    (budget : Nat) (owners : Ownership) (node : TreeNode family)
    (target : InstanceRef) (error : TreeError) : Except TreeError (TreePrepared family effects) := do
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    match node with
    | .node kind reference current presentation children _ emit =>
      unless owners.isLive target && pathContains reference.path target.path do
        throw (.missingOwner target)
      let recover : Except TreeError (TreePrepared family effects) := do
        let some next := program.recover kind current.props current.state error | throw error
        prepareTreeNodeWith program activateNew (budget + 1) owners kind reference
          ⟨current.props, next.state⟩ children next.plan next.outputs emit false
      if reference == target then recover
      else
        let attempt : Except TreeError (TreePrepared family effects) := do
          let (owners, reversed, changes, found) ← children.foldlM
            (init := (owners, [], ({} : TreeChanges family effects), false))
            fun (owners, reversed, changes, found) child => do
              if pathContains child.reference.path target.path then
                let next ← prepareTreeRecovery program activateNew budget owners child target error
                pure (next.owners, next.tree :: reversed, accumulateChanges changes next.changes, true)
              else pure (owners, child :: reversed, changes, found)
          unless found do throw (.missingOwner target)
          let children := reversed.reverse
          let rendered ← presentation.render reference children
          let owners := owners.rendered reference
          pure ⟨owners, .node kind reference current presentation children rendered emit, reverseChanges changes⟩
        match attempt with
        | .ok next => pure next
        | .error _ => recover
termination_by budget

private def prepareTreeBatch (program : TreeProgram family effects) (activateNew : Bool)
    (budget : Nat) (owners : Ownership) (node : TreeNode family) (input : TreeInput family) :
    Except TreeError (TreePrepared family effects) := do
  let .ok deliveries := input.before
    | return ← prepareTreeRecovery program activateNew budget owners node input.target
        (.invalidForm input.target (match input.before with | .error message => message | .ok _ => ""))
  let mut prepared : TreePrepared family effects := ⟨owners, node, {}⟩
  for delivery in deliveries do
    unless delivery.target.session == input.target.session &&
        delivery.target != input.target && pathContains input.target.path delivery.target.path do
      return ← prepareTreeRecovery program activateNew budget owners node input.target
        (.invalidForm input.target "A form contributor is outside its owner subtree")
    unless prepared.owners.isLive delivery.target do return ⟨owners, node, {}⟩
    let next ← prepareTreeInputWith program activateNew false budget prepared.owners prepared.tree
      ⟨delivery.kind, delivery.target, .message delivery.value, none, .ok []⟩
    prepared := { next with changes := accumulateChanges prepared.changes next.changes }
  let next ← prepareTreeInputWith program activateNew true budget prepared.owners prepared.tree input
  return { next with changes := reverseChanges (accumulateChanges prepared.changes next.changes) }

def prepareTreeInput (program : TreeProgram family effects) (budget : Nat)
    (owners : Ownership) (node : TreeNode family) (input : TreeInput family) :
    Except TreeError (TreePrepared family effects) :=
  prepareTreeBatch program true budget owners node input

def prepareTreeInputInactive (program : TreeProgram family effects) (budget : Nat)
    (owners : Ownership) (node : TreeNode family) (input : TreeInput family) :
    Except TreeError (TreePrepared family effects) :=
  prepareTreeBatch program false budget owners node input

def prepareTreeActivation (program : TreeProgram family effects) (budget : Nat)
    (owners : Ownership) (node : TreeNode family) :
    Except TreeError (TreePrepared family effects) := do
  match budget with
  | 0 => throw .depthLimit
  | budget + 1 =>
    match node with
    | .node kind reference current presentation children _ emit =>
      let prepare : Except TreeError (TreePrepared family effects) := do
        unless owners.isLive reference do throw (.missingOwner reference)
        let plan := (program.component kind).activate current.props current.state
        match plan.validate with
        | .error error => throw (.invalidPlan reference error)
        | .ok () => pure ()
        let changes : TreeChanges family effects := {
          plans := [⟨reference, plan.map fun message => ⟨kind, reference, message, .ok []⟩⟩]
        }
        let (owners, reversed, changes) ← children.foldlM (init := (owners, [], changes))
          fun (owners, reversed, changes) child => do
            let prepared ← prepareTreeActivation program budget owners child
            pure (prepared.owners, prepared.tree :: reversed, accumulateChanges changes prepared.changes)
        let children := reversed.reverse
        let rendered ← presentation.render reference children
        let owners := owners.rendered reference
        pure ⟨owners, .node kind reference current presentation children rendered emit, reverseChanges changes⟩
      match prepare with
      | .ok prepared => pure prepared
      | .error error =>
        match program.recover kind current.props current.state error with
        | none => throw error
        | some recovered =>
          prepareTreeNodeWith program true (budget + 1) owners kind reference
            ⟨current.props, recovered.state⟩ children recovered.plan recovered.outputs emit false
termination_by budget

end Web.Runtime
