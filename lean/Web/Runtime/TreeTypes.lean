import Core.Transition
import Html.Map
import Runtime.Identity
import Runtime.Operation
import Runtime.Queue

namespace Web.Runtime

structure TreeFamily where
  Kind : Type
  kindEq : DecidableEq Kind
  kindName : Kind → String
  kindName_injective : Function.Injective kindName
  Props : Kind → Type
  State : Kind → Type
  Msg : Kind → Type
  Output : Kind → Type
  Slot : Kind → Type
  slotName : (kind : Kind) → Slot kind → String
  slotName_injective : ∀ kind, Function.Injective (slotName kind)
  childAllowed : (parent : Kind) → Slot parent → Kind → Prop
  Key : (kind : Kind) → Slot kind → Type
  keyName : (kind : Kind) → (slot : Slot kind) → Key kind slot → String
  keyName_injective : ∀ kind slot, Function.Injective (keyName kind slot)

instance (family : TreeFamily) : DecidableEq family.Kind := family.kindEq

abbrev TreeFamily.simple (Kind : Type) [DecidableEq Kind] (name : Kind → String)
    (unique : Function.Injective name) (Props State Msg Output : Kind → Type) : TreeFamily where
  Kind := Kind
  kindEq := inferInstance
  kindName := name
  kindName_injective := unique
  Props := Props
  State := State
  Msg := Msg
  Output := Output
  Slot _ := String
  slotName _ := id
  slotName_injective _ := fun _ _ equal => equal
  childAllowed _ _ _ := True
  Key _ _ := String
  keyName _ _ := id
  keyName_injective _ _ := fun _ _ equal => equal

structure TreeDelivery (family : TreeFamily) where
  kind : family.Kind
  target : InstanceRef
  value : family.Msg kind

structure TreeMessage (family : TreeFamily) where
  kind : family.Kind
  target : InstanceRef
  value : family.Msg kind
  before : Except String (List (TreeDelivery family)) := .ok []

structure TreeInput (family : TreeFamily) where
  kind : family.Kind
  target : InstanceRef
  value : ComponentInput (family.Props kind) (family.Msg kind)
  completion : Option OperationToken := none
  before : Except String (List (TreeDelivery family)) := .ok []

def TreeMessage.input (message : TreeMessage family) : TreeInput family :=
  ⟨message.kind, message.target, .message message.value, none, message.before⟩

structure ChildPlacement (family : TreeFamily) (parent : family.Kind) where
  slot : family.Slot parent
  key : family.Key parent slot
  kind : family.Kind
  allowed : family.childAllowed parent slot kind
  props : family.Props kind
  output : family.Output kind → family.Msg parent

def ChildPlacement.identity (placement : ChildPlacement family parent) : ChildKey :=
  ⟨family.slotName parent placement.slot,
    family.kindName placement.kind,
    family.keyName parent placement.slot placement.key⟩

structure TreeFormBinding (Msg : Type) where
  identity : String
  mode : Forms.SubmissionMode := .intercept
  handle : Forms.FormInput → Msg

inductive TreeView (family : TreeFamily) (kind : family.Kind) where
  | html (content : Html (family.Msg kind))
  | child (placement : ChildPlacement family kind)
  | fragment (children : List (TreeView family kind))
  | keyed (identity : String) (children : List (String × TreeView family kind))
  | located (source : Html.SourceLocation) (content : TreeView family kind)
  | form (binding : TreeFormBinding (family.Msg kind)) (attributes : List Html.Attribute)
      (children : List (TreeView family kind))
  | element (name : Html.ElementName) (attributes : List Html.Attribute)
      (properties : List Html.Property) (events : List (Html.EventBinding (family.Msg kind)))
      (children : List (TreeView family kind))

instance : Coe (Html (family.Msg kind)) (TreeView family kind) := ⟨TreeView.html⟩
instance : Coe String (TreeView family kind) := ⟨TreeView.html ∘ Html.text⟩

instance : Html.Builder (family.Msg kind) (TreeView family kind) where
  text := .html ∘ Html.text
  element := TreeView.element
  fragment := TreeView.fragment
  keyed := TreeView.keyed
  located := TreeView.located

def TreeView.placements : TreeView family kind → List (ChildPlacement family kind)
  | .html _ => []
  | .child placement => [placement]
  | .located _ content => content.placements
  | .keyed _ children => children.flatMap fun child => child.2.placements
  | .fragment children | .form _ _ children | .element _ _ _ _ children => children.flatMap placements
termination_by view => sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

inductive TreeError where
  | depthLimit
  | ownership (error : OwnershipError)
  | duplicateChild (owner : InstanceRef) (slot key : String)
  | invalidPlan (owner : InstanceRef) (error : PlanError)
  | invalidHtml (owner : InstanceRef) (errors : List Html.ValidationError)
  | invalidForm (owner : InstanceRef) (message : String)
  | host (owner : InstanceRef) (message : String)
  | childShape
  | wrongKind (owner : InstanceRef)
  | missingOwner (owner : InstanceRef)
  | queueFailure (failure : QueueFailure)
  deriving Repr


structure TreeProgram (family : TreeFamily) (effects : EffectSig) where
  component : (kind : family.Kind) →
    Component effects (family.Props kind) (family.State kind) (family.Msg kind)
      (family.Output kind) (TreeView family kind)
  reuse : (kind : family.Kind) → family.Props kind → family.Props kind → Bool :=
    fun _ _ _ => false
  recover : (kind : family.Kind) → family.Props kind → family.State kind → TreeError →
    Option (Step effects (family.State kind) (family.Msg kind) (family.Output kind)) :=
      fun _ _ _ _ => none

def TreeProgram.withView (program : TreeProgram family effects) (selected : family.Kind)
    (view : family.Props selected → family.State selected → TreeView family selected) :
    TreeProgram family effects where
  component kind :=
    if same : kind = selected then same ▸ { program.component selected with view }
    else program.component kind
  recover := program.recover
  reuse := program.reuse

/-- Skip a retained child's receive and view phases when its props are equal. -/
def TreeProgram.memoizeProps (program : TreeProgram family effects) (selected : family.Kind)
    [DecidableEq (family.Props selected)] : TreeProgram family effects := {
  program with reuse := fun kind =>
    if same : kind = selected then same ▸ (fun left right : family.Props selected => decide (left = right))
    else program.reuse kind
}

def TreeProgram.withErrorBoundary (program : TreeProgram family effects) (selected : family.Kind)
    (handle : family.Props selected → family.State selected → TreeError →
      Step effects (family.State selected) (family.Msg selected) (family.Output selected)) :
    TreeProgram family effects := {
  program with recover := fun kind =>
    if same : kind = selected then same ▸ (fun props state error => some (handle props state error))
    else program.recover kind
}

inductive TreeEmission (family : TreeFamily) where
  | parent (message : TreeMessage family)
  | external (kind : family.Kind) (value : family.Output kind)

inductive TreeNode (family : TreeFamily) where
  | node (kind : family.Kind) (reference : InstanceRef)
      (current : ComponentState (family.Props kind) (family.State kind))
      (presentation : TreeView family kind) (children : List (TreeNode family))
      (rendered : Html (TreeMessage family))
      (emit : family.Output kind → TreeEmission family)

def TreeNode.reference : TreeNode family → InstanceRef
  | .node _ reference _ _ _ _ _ => reference

def TreeNode.kind : TreeNode family → family.Kind
  | .node kind _ _ _ _ _ _ => kind

def TreeNode.children : TreeNode family → List (TreeNode family)
  | .node _ _ _ _ children _ _ => children

def TreeNode.rendered : TreeNode family → Html (TreeMessage family)
  | .node _ _ _ _ _ rendered _ => rendered

def TreeNode.state? (wanted : family.Kind) : TreeNode family → Option (family.State wanted)
  | .node kind _ current _ _ _ _ =>
    if same : kind = wanted then some (same ▸ current.state) else none


structure TreePlan (family : TreeFamily) (effects : EffectSig) where
  owner : InstanceRef
  plan : Plan effects (TreeMessage family)

structure TreeChanges (family : TreeFamily) (effects : EffectSig) where
  cleanup : List ResourceRef := []
  plans : List (TreePlan family effects) := []
  outputs : List (TreeEmission family) := []

def TreeChanges.append (left right : TreeChanges family effects) : TreeChanges family effects :=
  ⟨left.cleanup ++ right.cleanup, left.plans ++ right.plans, left.outputs ++ right.outputs⟩

structure TreePrepared (family : TreeFamily) (effects : EffectSig) where
  owners : Ownership
  tree : TreeNode family
  changes : TreeChanges family effects

structure TreeRuntime (family : TreeFamily) (effects : EffectSig) where
  owners : Ownership
  operations : Operations := {}
  tree : TreeNode family
  queue : DispatchQueue (TreeInput family)

structure TreePhases (family : TreeFamily) (effects : EffectSig) where
  cleanup : List ResourceRef := []
  cancelled : List OperationToken := []
  /-- Resource replacement decisions belong here; acquisition belongs to `afterDom`. -/
  beforeDom : List (TreePlan family effects) := []
  afterDom : List (TreePlan family effects) := []
  externalOutputs : List (TreeEmission family) := []

end Web.Runtime
