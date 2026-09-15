import Html.Model

namespace Web.IR

structure InsertionContext where
  parent : Option Html.ElementName := none
  deriving DecidableEq, Repr

inductive StaticTree where
  | text (value : String)
  | element (name : Html.ElementName) (attributes : List Html.Attribute)
      (properties : List Html.Property) (children : List StaticTree)
  | fragment (children : List StaticTree)

def StaticTree.interpret : StaticTree → Html.Tree Msg
  | .text value => .text value
  | .element name attributes properties children =>
      .element name attributes properties [] (children.map interpret)
  | .fragment children => .fragment (children.map interpret)
termination_by tree => sizeOf tree

structure StaticTemplate where
  identity : String
  context : InsertionContext
  tree : StaticTree

inductive View (Msg : Type) where
  | static (template : StaticTemplate)
  | text (value : String)
  | element (name : Html.ElementName) (attributes : List Html.Attribute)
      (properties : List Html.Property) (events : List (Html.EventBinding Msg))
      (children : List (View Msg))
  | fragment (children : List (View Msg))
  | conditional (identity : String) (condition : Bool) (whenTrue whenFalse : View Msg)
  | keyed (identity : String) (children : List (String × View Msg))
  | component (boundary : Html.ComponentBoundary) (content : View Msg)
  | foreign (boundary : Html.ForeignBoundary) (binding : Html.ForeignBinding Msg := {})
  | dynamic (content : Html Msg)
  | located (source : Html.SourceLocation) (content : View Msg)
  | control (binding : Html.ControlBinding Msg) (content : View Msg)
  | form (binding : Html.FormBinding Msg) (content : View Msg)

def View.interpret : View Msg → Html.Tree Msg
  | .static template => template.tree.interpret
  | .text value => .text value
  | .element name attributes properties events children =>
      .element name attributes properties events (children.map interpret)
  | .fragment children => .fragment (children.map interpret)
  | .conditional identity condition whenTrue whenFalse =>
      .branch identity condition (interpret (if condition then whenTrue else whenFalse))
  | .keyed identity children =>
      .keyed identity (children.map fun child => (child.1, interpret child.2))
  | .component boundary content => .component boundary (interpret content)
  | .foreign boundary binding => .foreign boundary binding
  | .dynamic content => content.interpret
  | .located _ content => interpret content
  | .control binding content => .control binding (interpret content)
  | .form binding content => .form binding (interpret content)
termination_by view => sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | split <;> decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

def lower : Html Msg → View Msg
  | .text value => .text value
  | .element name attributes properties events children =>
      .element name attributes properties events (children.map lower)
  | .fragment children => .fragment (children.map lower)
  | .conditional identity condition whenTrue whenFalse =>
      .conditional identity condition (lower whenTrue) (lower whenFalse)
  | .keyed identity children =>
      .keyed identity (children.map fun child => (child.1, lower child.2))
  | .component boundary content => .component boundary (lower content)
  | .foreign boundary binding => .foreign boundary binding
  | .located source content => .located source (lower content)
  | .control binding content => .control binding (lower content)
  | .form binding content => .form binding (lower content)
  | .raw boundary => .dynamic (.raw boundary)
termination_by html => sizeOf html
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

structure CompiledView (State Msg : Type) (view : State → Html Msg) where
  evaluate : State → View Msg
  preserves : ∀ state, (evaluate state).interpret = (view state).interpret

def fallback (view : State → Html Msg) : CompiledView State Msg view where
  evaluate := fun state => .dynamic (view state)
  preserves := fun _ => by simp only [View.interpret]

end Web.IR
