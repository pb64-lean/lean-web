import Std.Data.TreeMap.Basic
import Html.Security
import Html.Forms
import Html.Raw

namespace Web

inductive Html (Msg : Type) where
  | text (value : String)
  | element (name : Html.ElementName) (attributes : List Html.Attribute)
      (properties : List Html.Property) (events : List (Html.EventBinding Msg))
      (children : List (Html Msg))
  | fragment (children : List (Html Msg))
  | conditional (identity : String) (condition : Bool) (whenTrue whenFalse : Html Msg)
  | keyed (identity : String) (children : List (String × Html Msg))
  | component (boundary : Html.ComponentBoundary) (content : Html Msg)
  | foreign (boundary : Html.ForeignBoundary) (binding : Html.ForeignBinding Msg := {})
  | raw (boundary : Html.Raw.Boundary)
  | located (source : Html.SourceLocation) (content : Html Msg)
  | control (binding : Html.ControlBinding Msg) (content : Html Msg)
  | form (binding : Html.FormBinding Msg) (content : Html Msg)

namespace Html

instance : Coe String (Html Msg) := ⟨Html.text⟩

class Builder (Msg : outParam Type) (View : Type) where
  text : String → View
  element : ElementName → List Attribute → List Property → List (EventBinding Msg) → List View → View
  fragment : List View → View
  keyed : String → List (String × View) → View
  located : SourceLocation → View → View

@[default_instance]
instance : Builder Msg (Html Msg) where
  text := Html.text
  element := Html.element
  fragment := Html.fragment
  keyed := Html.keyed
  located := Html.located

inductive Tree (Msg : Type) where
  | text (value : String)
  | element (name : ElementName) (attributes : List Attribute)
      (properties : List Property) (events : List (EventBinding Msg))
      (children : List (Tree Msg))
  | fragment (children : List (Tree Msg))
  | branch (identity : String) (condition : Bool) (content : Tree Msg)
  | keyed (identity : String) (children : List (String × Tree Msg))
  | component (boundary : ComponentBoundary) (content : Tree Msg)
  | foreign (boundary : ForeignBoundary) (binding : ForeignBinding Msg := {})
  | raw (boundary : Raw.Boundary)
  | control (binding : ControlBinding Msg) (content : Tree Msg)
  | form (binding : FormBinding Msg) (content : Tree Msg)

def interpret : Html Msg → Tree Msg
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
  | .raw boundary => .raw boundary
  | .located _ content => interpret content
  | .control binding content => .control binding (interpret content)
  | .form binding content => .form binding (interpret content)
termination_by html => sizeOf html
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

def firstDuplicate (keys : List String) : Option String :=
  (keys.foldr (init := (({} : Std.TreeMap String Unit), none)) fun key (seen, duplicate) =>
    (seen.insert key (), if seen.contains key then some key else duplicate)).2

inductive ValidationIssue where
  | duplicateKey (identity key : String)
  | passiveCancellation (name : ElementName) (eventType : EventType)
  | content (issue : ContentIssue)
  | invalidControl (identity : String)
  | invalidForm (identity : String)
  | invalidRaw (identity : String)
  deriving DecidableEq, Repr

structure ValidationError where
  path : List String
  issue : ValidationIssue
  deriving DecidableEq, Repr

private def eventIssues (name : ElementName) (events : List (EventBinding Msg)) :
    List ValidationError :=
  events.filterMap fun event =>
    if event.policy.valid then none
    else some ⟨[], .passiveCancellation name event.eventType⟩

private def prependPath (part : String) (errors : List ValidationError) :
    List ValidationError :=
  errors.map fun error => { error with path := part :: error.path }

def validate : Html Msg → List ValidationError
  | .text _ => []
  | .element name attributes properties events children =>
      (contentIssues name attributes properties).map (fun issue => ⟨[], .content issue⟩) ++
        eventIssues name events ++ children.flatMap validate
  | .fragment children => children.flatMap validate
  | .conditional identity condition whenTrue whenFalse =>
      prependPath identity (validate (if condition then whenTrue else whenFalse))
  | .keyed identity children =>
      let duplicates := match firstDuplicate (children.map Prod.fst) with
        | none => []
        | some key => [⟨[], .duplicateKey identity key⟩]
      prependPath identity (duplicates ++ children.flatMap fun child =>
        prependPath child.1 (validate child.2))
  | .component boundary content =>
      prependPath boundary.slot (prependPath boundary.key (validate content))
  | .foreign boundary _ =>
      (contentIssues boundary.host boundary.attributes boundary.properties).map
        fun issue => ⟨[], .content issue⟩
  | .raw boundary =>
      (if boundary.valid then [] else [⟨[], .invalidRaw boundary.identity⟩]) ++
        (contentIssues boundary.host boundary.attributes []).map fun issue => ⟨[], .content issue⟩
  | .located _ content => validate content
  | .control binding content =>
      let errors := if binding.identity.isEmpty then [⟨[], .invalidControl binding.identity⟩]
        else match content with
        | .element name _ _ _ _ =>
            if binding.surface.validHost name then []
            else [⟨[], .invalidControl binding.identity⟩]
        | _ => [⟨[], .invalidControl binding.identity⟩]
      errors ++ prependPath binding.identity (validate content)
  | .form binding content =>
      let errors := match content with
        | .element name _ _ _ _ =>
            if name.space == .html && name.localName == "form" then []
            else [⟨[], .invalidForm binding.identity⟩]
        | _ => [⟨[], .invalidForm binding.identity⟩]
      errors ++ prependPath binding.identity (validate content)
termination_by html => sizeOf html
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

def Tree.textContent : Tree Msg → String
  | .text value => value
  | .element _ _ _ _ children | .fragment children =>
      String.join (children.map textContent)
  | .branch _ _ content | .component _ content | .control _ content | .form _ content => textContent content
  | .keyed _ children => String.join (children.map fun child => textContent child.2)
  | .foreign _ _ | .raw _ => ""
termination_by tree => sizeOf tree
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

end Html
end Web
