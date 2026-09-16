import Html.Model

namespace Web.Browser

def browserViewFormat : Nat := 4

def htmlKind : Html Msg → String
  | .text _ => "text"
  | .element .. => "element"
  | .fragment _ => "fragment"
  | .conditional .. => "conditional"
  | .keyed .. => "keyed"
  | .component .. => "component"
  | .foreign _ _ => "foreign"
  | .raw _ => "raw"
  | .located .. => "located"
  | .control .. => "control"
  | .form .. => "form"

def htmlText : Html Msg → String
  | .text value => value
  | _ => ""

def htmlTag : Html Msg → String
  | .element name .. => name.localName
  | .foreign boundary _ => boundary.host.localName
  | .raw boundary => boundary.host.localName
  | _ => ""

private def namespaceUri : Html.Namespace → String
  | .html => "http://www.w3.org/1999/xhtml"
  | .svg => "http://www.w3.org/2000/svg"
  | .mathml => "http://www.w3.org/1998/Math/MathML"
  | .custom uri => uri

def htmlNamespace : Html Msg → String
  | .element name .. => namespaceUri name.space
  | .foreign boundary _ => namespaceUri boundary.host.space
  | .raw boundary => namespaceUri boundary.host.space
  | _ => ""

def htmlChildren : Html Msg → Array (Html Msg)
  | .element _ _ _ _ children | .fragment children => children.toArray
  | .conditional _ condition whenTrue whenFalse => #[if condition then whenTrue else whenFalse]
  | .keyed _ children => (children.map Prod.snd).toArray
  | .component _ content | .located _ content | .control _ content | .form _ content => #[content]
  | _ => #[]

def htmlKeys : Html Msg → Array String
  | .keyed _ children => (children.map Prod.fst).toArray
  | _ => #[]

def htmlIdentity : Html Msg → String
  | .conditional identity .. | .keyed identity _ => identity
  | .foreign boundary _ => boundary.identity
  | .raw boundary => boundary.identity
  | .control binding _ => binding.identity
  | .form binding _ => binding.identity
  | _ => ""

def htmlCondition : Html Msg → Bool
  | .conditional _ condition .. => condition
  | _ => false

def htmlSlot : Html Msg → String
  | .component boundary _ => boundary.slot
  | _ => ""

def htmlComponentType : Html Msg → String
  | .component boundary _ => boundary.componentType
  | _ => ""

def htmlComponentKey : Html Msg → String
  | .component boundary _ => boundary.key
  | _ => ""

def htmlAdapter : Html Msg → String
  | .foreign boundary _ => boundary.adapter
  | _ => ""

def htmlForeignHydration : Html Msg → String
  | .foreign boundary _ => match boundary.hydration with | .adopt => "adopt" | .replace => "replace"
  | _ => "adopt"

def foreignProps : Html Msg → Codec.Value
  | .foreign _ binding => binding.props
  | _ => .null

def foreignHasHandler : Html Msg → Bool
  | .foreign _ binding => binding.handle.isSome
  | _ => false

def foreignResult (view : Html Msg) (value : Codec.Value) : Except Codec.Error (Option Msg) :=
  match view with
  | .foreign _ binding => match binding.handle with
    | some handle => handle value
    | none => .ok none
  | _ => .ok none

def foreignResultError : Except Codec.Error (Option Msg) → Array String
  | .error error => #[reprStr error]
  | .ok _ => #[]

def foreignResultMessages : Except Codec.Error (Option Msg) → Array Msg
  | .ok value => value.toArray
  | .error _ => #[]

def htmlAttributes : Html Msg → Array Html.Attribute
  | .element _ attributes .. => attributes.toArray
  | .foreign boundary _ => boundary.attributes.toArray
  | .raw boundary => boundary.attributes.toArray
  | _ => #[]

def htmlProperties : Html Msg → Array Html.Property
  | .element _ _ properties .. => properties.toArray
  | .foreign boundary _ => boundary.properties.toArray
  | _ => #[]

def htmlEvents : Html Msg → Array (Html.EventBinding Msg)
  | .element _ _ _ events _ => events.toArray
  | _ => #[]

def htmlSource : Html Msg → Array Html.SourceLocation
  | .located source _ => #[source]
  | _ => #[]

def rawSourceKind : Html Msg → String
  | .raw { source := .deliberatelyTrusted _, .. } => "trusted"
  | .raw { source := .sanitize .., .. } => "sanitize"
  | _ => ""

def rawText : Html Msg → String
  | .raw { source := .deliberatelyTrusted markup, .. } => markup
  | .raw { source := .sanitize _ input, .. } => input
  | _ => ""

def rawSanitizer : Html Msg → String
  | .raw { source := .sanitize name _, .. } => name
  | _ => ""

def rawServerMode : Html Msg → String
  | .raw { server := .placeholder, .. } => "placeholder"
  | .raw { server := .render, .. } => "render"
  | _ => "reject"

def sourceFile (source : Html.SourceLocation) : String := source.file

def sourceLine (source : Html.SourceLocation) : Nat := source.line

def sourceColumn (source : Html.SourceLocation) : Nat := source.column

private def attributeKey : Html.Attribute → Html.AttributeName
  | .text name _ | .boolean name _ => name

def attributeName (item : Html.Attribute) : String := (attributeKey item).localName

def attributeNamespace (item : Html.Attribute) : String :=
  (attributeKey item).namespaceUri.getD ""

def attributeValue (item : Html.Attribute) : String := item.serializedValue.getD ""

def attributePresent (item : Html.Attribute) : Bool := item.serializedValue.isSome

def propertyName : Html.Property → String
  | .value _ => "value"
  | .checked _ => "checked"
  | .selected _ => "selected"
  | .disabled _ => "disabled"
  | .readOnly _ => "readOnly"
  | .tabIndex _ => "tabIndex"
  | .customText name _ | .customBoolean name _ | .customInteger name _ => name

def propertyKind : Html.Property → String
  | .value _ | .customText .. => "string"
  | .checked _ | .selected _ | .disabled _ | .readOnly _ | .customBoolean .. => "boolean"
  | .tabIndex _ | .customInteger .. => "integer"

def propertyText : Html.Property → String
  | .value value | .customText _ value => value
  | _ => ""

def propertyBoolean : Html.Property → Bool
  | .checked value | .selected value | .disabled value | .readOnly value
    | .customBoolean _ value => value
  | _ => false

def propertyInteger : Html.Property → Int
  | .tabIndex value | .customInteger _ value => value
  | _ => 0

end Web.Browser
