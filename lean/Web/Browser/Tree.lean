import Runtime.Tree

namespace Web.Browser

def ownerSession (owner : Runtime.InstanceRef) : Nat := owner.session

def ownerGeneration (owner : Runtime.InstanceRef) : Nat := owner.generation

def ownerPath (owner : Runtime.InstanceRef) : Array Runtime.ChildKey := owner.path.toArray

def childSlot (child : Runtime.ChildKey) : String := child.slot

def childType (child : Runtime.ChildKey) : String := child.componentType

def childKey (child : Runtime.ChildKey) : String := child.key

def ownershipScopes (owners : Runtime.Ownership) : Array Runtime.Scope := owners.scopes.toArray

def scopeOwner (scope : Runtime.Scope) : Runtime.InstanceRef := scope.reference

def scopeParent (owners : Runtime.Ownership) (scope : Runtime.Scope) : Array Runtime.InstanceRef :=
  if scope.reference.path.isEmpty then #[]
  else (owners.scopes.find? fun candidate =>
    candidate.reference.session == scope.reference.session &&
      candidate.reference.path == scope.reference.path.dropLast).map (·.reference) |>.toArray

def resourceOwner (resource : Runtime.ResourceRef) : Runtime.InstanceRef := resource.owner

def resourceSerial (resource : Runtime.ResourceRef) : Nat := resource.serial

def treePreparedValues (result : Except Runtime.TreeError (Runtime.TreePrepared family effects)) :
    Array (Runtime.TreePrepared family effects) :=
  match result with
  | .ok prepared => #[prepared]
  | .error _ => #[]

def treeErrorText (error : Runtime.TreeError) : String := reprStr error

def treePreparedErrors (result : Except Runtime.TreeError (Runtime.TreePrepared family effects)) :
    Array String :=
  match result with
  | .ok _ => #[]
  | .error error => #[treeErrorText error]

def preparedOwners (prepared : Runtime.TreePrepared family effects) : Runtime.Ownership :=
  prepared.owners

def preparedTree (prepared : Runtime.TreePrepared family effects) : Runtime.TreeNode family :=
  prepared.tree

def preparedPlans (prepared : Runtime.TreePrepared family effects) :
    Array (Runtime.TreePlan family effects) := prepared.changes.plans.toArray

def preparedOutputs (prepared : Runtime.TreePrepared family effects) :
    Array (Runtime.TreeEmission family) := prepared.changes.outputs.toArray

def preparedCleanup (prepared : Runtime.TreePrepared family effects) : Array Runtime.ResourceRef :=
  prepared.changes.cleanup.toArray

def treeNodeView (node : Runtime.TreeNode family) : Html (Runtime.TreeMessage family) := node.rendered

def treeNodeOwner (node : Runtime.TreeNode family) : Runtime.InstanceRef := node.reference

def treeNodeChildren (node : Runtime.TreeNode family) : Array (Runtime.TreeNode family) :=
  node.children.toArray

def treePlanOwner (plan : Runtime.TreePlan family effects) : Runtime.InstanceRef := plan.owner

def treePlanValue (plan : Runtime.TreePlan family effects) :
    Plan effects (Runtime.TreeMessage family) := plan.plan

def treeMessageOwner (message : Runtime.TreeMessage family) : Runtime.InstanceRef := message.target

def treeMessageInput (message : Runtime.TreeMessage family) : Runtime.TreeInput family := message.input

def treeInputOwner (input : Runtime.TreeInput family) : Runtime.InstanceRef := input.target

structure ExternalOutput (family : Runtime.TreeFamily) where
  kind : family.Kind
  value : family.Output kind

def treeEmissionMessages : Runtime.TreeEmission family → Array (Runtime.TreeMessage family)
  | .parent message => #[message]
  | .external .. => #[]

def treeEmissionExternals : Runtime.TreeEmission family → Array (ExternalOutput family)
  | .parent _ => #[]
  | .external kind value => #[⟨kind, value⟩]

def externalKind (output : ExternalOutput family) : family.Kind := output.kind

def externalValue (output : ExternalOutput family) : family.Output output.kind := output.value

end Web.Browser
