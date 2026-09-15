import Runtime.TreeTypes

namespace Web.Runtime

@[simp] theorem TreeFamily.kindName_eq (family : TreeFamily) {left right : family.Kind} :
    family.kindName left = family.kindName right ↔ left = right :=
  ⟨fun equal => family.kindName_injective equal, congrArg family.kindName⟩

structure TreeEmbedding (source target : TreeFamily) where
  kind : source.Kind → target.Kind
  kind_injective : Function.Injective kind
  props : ∀ k, source.Props k = target.Props (kind k)
  state : ∀ k, source.State k = target.State (kind k)
  message : ∀ k, source.Msg k = target.Msg (kind k)
  output : ∀ k, source.Output k = target.Output (kind k)
  slot : (k : source.Kind) → source.Slot k → target.Slot (kind k)
  key : (k : source.Kind) → (s : source.Slot k) → source.Key k s → target.Key (kind k) (slot k s)
  allowed : ∀ parent s child, source.childAllowed parent s child →
    target.childAllowed (kind parent) (slot parent s) (kind child)

def TreeEmbedding.placement (mapping : TreeEmbedding source target)
    (value : ChildPlacement source parent) : ChildPlacement target (mapping.kind parent) where
  slot := mapping.slot parent value.slot
  key := mapping.key parent value.slot value.key
  kind := mapping.kind value.kind
  allowed := mapping.allowed parent value.slot value.kind value.allowed
  props := cast (mapping.props value.kind) value.props
  output := fun output => cast (mapping.message parent)
    (value.output (cast (mapping.output value.kind).symm output))

def TreeEmbedding.view (mapping : TreeEmbedding source target) {kind : source.Kind}
    (value : TreeView source kind) : TreeView target (mapping.kind kind) :=
  match value with
  | .html content => .html (content.map (cast (mapping.message kind)))
  | .child placement => .child (mapping.placement placement)
  | .fragment children => .fragment (children.map mapping.view)
  | .keyed identity children => .keyed identity (children.map fun child => (child.1, mapping.view child.2))
  | .located location child => .located location (mapping.view child)
  | .form binding attributes children => .form
      { binding with handle := fun input => cast (mapping.message kind) (binding.handle input) }
      attributes (children.map mapping.view)
  | .element name attributes properties events children =>
      .element name attributes properties (events.map (·.map (cast (mapping.message kind))))
        (children.map mapping.view)
termination_by sizeOf value
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

def TreeEmbedding.step (mapping : TreeEmbedding source target) {kind : source.Kind}
    (value : Step effects (source.State kind) (source.Msg kind) (source.Output kind)) :
    Step effects (target.State (mapping.kind kind)) (target.Msg (mapping.kind kind))
      (target.Output (mapping.kind kind)) where
  state := cast (mapping.state kind) value.state
  plan := value.plan.map (cast (mapping.message kind))
  outputs := value.outputs.map (cast (mapping.output kind))

def TreeEmbedding.component (mapping : TreeEmbedding source target)
    (program : TreeProgram source effects) (kind : source.Kind) :
    Component effects (target.Props (mapping.kind kind)) (target.State (mapping.kind kind))
      (target.Msg (mapping.kind kind)) (target.Output (mapping.kind kind))
      (TreeView target (mapping.kind kind)) where
  init props := cast (mapping.state kind) ((program.component kind).init (cast (mapping.props kind).symm props))
  activate props state := ((program.component kind).activate
    (cast (mapping.props kind).symm props) (cast (mapping.state kind).symm state)).map
      (cast (mapping.message kind))
  receive previous next state := mapping.step ((program.component kind).receive
    (cast (mapping.props kind).symm previous) (cast (mapping.props kind).symm next)
    (cast (mapping.state kind).symm state))
  update props state message := mapping.step ((program.component kind).update
    (cast (mapping.props kind).symm props) (cast (mapping.state kind).symm state)
    (cast (mapping.message kind).symm message))
  view props state := mapping.view ((program.component kind).view
    (cast (mapping.props kind).symm props) (cast (mapping.state kind).symm state))

def TreeEmbedding.recover (mapping : TreeEmbedding source target)
    (program : TreeProgram source effects) (kind : source.Kind)
    (props : target.Props (mapping.kind kind)) (state : target.State (mapping.kind kind))
    (error : TreeError) : Option (Step effects (target.State (mapping.kind kind))
      (target.Msg (mapping.kind kind)) (target.Output (mapping.kind kind))) :=
  (program.recover kind (cast (mapping.props kind).symm props) (cast (mapping.state kind).symm state) error)
    |>.map mapping.step

structure TreeComponent (effects : EffectSig) where
  family : TreeFamily
  root : family.Kind
  program : TreeProgram family effects

def TreeProgram.asComponent (program : TreeProgram family effects) (root : family.Kind) :
    TreeComponent effects := ⟨family, root, program⟩

def TreeProgram.mapEffects (program : TreeProgram family source) (mapping : EffectMap source target) :
    TreeProgram family target where
  component kind := (program.component kind).mapEffects mapping
  recover kind props state error := (program.recover kind props state error).map (·.mapEffects mapping)

def TreeComponent.mapEffects (component : TreeComponent source) (mapping : EffectMap source target) :
    TreeComponent target := { component with program := component.program.mapEffects mapping }

end Web.Runtime
