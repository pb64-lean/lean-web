import Browser.Html
import IR.Patch
import IR.Transition

namespace Web.Browser

def treeHtml : Html.Tree Msg → Html Msg
  | .text value => .text value
  | .element name attributes properties events children =>
    .element name attributes properties events (children.map treeHtml)
  | .fragment children => .fragment (children.map treeHtml)
  | .branch identity condition child => .conditional identity condition (treeHtml child) (treeHtml child)
  | .keyed identity children => .keyed identity (children.map fun child => (child.1, treeHtml child.2))
  | .component boundary child => .component boundary (treeHtml child)
  | .foreign boundary binding => .foreign boundary binding
  | .raw boundary => .raw boundary
  | .control binding child => .control binding (treeHtml child)
  | .form binding child => .form binding (treeHtml child)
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

def irFormat : Nat := 1

def preparedStep (transition : IR.PreparedStep effects State Msg Output) : Step effects State Msg Output :=
  transition.step

def preparedPatch (transition : IR.PreparedStep effects State Msg Output) : IR.SomePatch Msg :=
  transition.patch

def irHtml (view : IR.View Msg) : Html Msg := treeHtml view.interpret

def irKind : IR.View Msg → String
  | .static _ => "static"
  | .dynamic _ => "dynamic"
  | .located .. => "located"
  | .text _ => "text"
  | .element .. => "element"
  | .fragment _ => "fragment"
  | .conditional .. => "conditional"
  | .keyed .. => "keyed"
  | .component .. => "component"
  | .foreign _ _ => "foreign"
  | .control .. => "control"
  | .form .. => "form"

def irChildren : IR.View Msg → Array (IR.View Msg)
  | .element _ _ _ _ children | .fragment children => children.toArray
  | .conditional _ condition yes no => #[if condition then yes else no]
  | .keyed _ children => (children.map Prod.snd).toArray
  | .component _ child | .control _ child | .form _ child | .located _ child => #[child]
  | _ => #[]

def irSource : IR.View Msg → Array Html.SourceLocation
  | .located source _ => #[source]
  | _ => #[]

def irTemplateIdentity : IR.View Msg → String
  | .static template => template.identity
  | _ => ""

def irTemplateContext : IR.View Msg → Array Html.ElementName
  | .static template => template.context.parent.toArray
  | _ => #[]

def elementLocalName (name : Html.ElementName) := name.localName
def elementNamespace (name : Html.ElementName) := htmlNamespace (Html.element (Msg := Unit) name [] [] [] [])

def patchKind (packed : IR.SomePatch Msg) : String :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .keep => "keep"
    | .replace _ => "replace"
    | .text _ => "text"
    | .element .. => "element"
    | .fragment _ => "fragment"
    | .branch _ => "conditional"
    | .keyed _ => "keyed"
    | .component _ => "component"
    | .control .. => "control"
    | .form .. => "form"

def patchReplacement (packed : IR.SomePatch Msg) : Html Msg :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .replace next => treeHtml next
    | _ => .fragment []

def patchText (packed : IR.SomePatch Msg) : String :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .text value => value
    | _ => ""

def changeIsSet {before after : α} : IR.Change α before after → Bool
  | .keep => false
  | .set _ => true

def patchAttributesChanged (packed : IR.SomePatch Msg) : Bool :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .element attributes _ _ _ => changeIsSet attributes
    | _ => false

def patchPropertiesChanged (packed : IR.SomePatch Msg) : Bool :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .element _ properties _ _ => changeIsSet properties
    | _ => false

def patchEventsChanged (packed : IR.SomePatch Msg) : Bool :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .element _ _ events _ => changeIsSet events
    | _ => false

def patchFields (packed : IR.SomePatch Msg) : Html Msg :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .element (name := name) attributes properties events _ =>
      .element name attributes.apply properties.apply events.apply []
    | .control binding _ => .control binding (.fragment [])
    | .form binding _ => .form binding (.fragment [])
    | .component (boundary := boundary) _ => .component boundary (.fragment [])
    | _ => .fragment []

def patchChildren (packed : IR.SomePatch Msg) : Array (IR.SomePatch Msg) :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .element _ _ _ children | .fragment children => children.pack.toArray
    | .branch child | .component child | .control _ child | .form _ child => #[child.pack]
    | .keyed children => (children.pack.map Prod.snd).toArray
    | _ => #[]

def patchKeys (packed : IR.SomePatch Msg) : Array String :=
  match packed with
  | ⟨_, _, patch⟩ => match patch with
    | .keyed children => (children.pack.map Prod.fst).toArray
    | _ => #[]

end Web.Browser
