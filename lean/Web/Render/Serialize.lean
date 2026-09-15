import Render.Types

namespace Web.Render

def markerValue (value : String) : String :=
  String.intercalate "." (value.toList.map fun character => toString character.toNat)

def marker (kind : String) (values : List String := []) : String :=
  "web:" ++ kind ++ String.join (values.map fun value => ":" ++ markerValue value)

def comment (value : String) : String := "<!--" ++ value ++ "-->"

def escapeText (value : String) : String :=
  String.join <| value.toList.map fun character => match character with
    | '&' => "&amp;"
    | '<' => "&lt;"
    | '>' => "&gt;"
    | '\r' => "&#13;"
    | _ => String.singleton character

def escapeAttribute (value : String) : String :=
  String.join <| value.toList.map fun character => match character with
    | '&' => "&amp;"
    | '<' => "&lt;"
    | '"' => "&quot;"
    | '\r' => "&#13;"
    | _ => String.singleton character

def namespaceUri : Html.Namespace → String
  | .html => "http://www.w3.org/1999/xhtml"
  | .svg => "http://www.w3.org/2000/svg"
  | .mathml => "http://www.w3.org/1998/Math/MathML"
  | .custom value => value

private def htmlSpace (name : Html.ElementName) : Bool := namespaceUri name.space == namespaceUri .html
private def svgSpace (name : Html.ElementName) : Bool := namespaceUri name.space == namespaceUri .svg
private def mathSpace (name : Html.ElementName) : Bool := namespaceUri name.space == namespaceUri .mathml
private def issue (context : Context) (code : String) : Diagnostic := ⟨code, context.path, context.source⟩
private def noNull (value : String) : Bool := !value.toList.contains (Char.ofNat 0)
private def asciiName (value : String) : Bool :=
  !value.isEmpty && value.toList.all fun character => character.isAlphanum && character.toNat < 128 ||
    character == '-' || character == '_' || character == ':' || character == '.'
private def elementName (value : String) : Bool :=
  asciiName value && (value.toList.head?).any (fun character => character.isAlpha && character.toNat < 128)
private def whitespace (value : String) : Bool := value.toList.all (fun character =>
  character == ' ' || character == '\t' || character == '\n' || character == '\r' || character == '\x0c')

def voidElements : List String := ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]
def textElements : List String := ["textarea", "title", "style", "iframe"]

private def attributeValue (attributes : List Html.Attribute) (name : String) : Option String :=
  (attributes.find? fun attr => match attr with
    | .text field _ | .boolean field _ => field.namespaceUri.isNone && field.localName == name).bind Html.Attribute.serializedValue

private def svgNames : List String := ["altGlyph", "altGlyphDef", "altGlyphItem", "animateColor", "animateMotion", "animateTransform", "clipPath", "feBlend", "feColorMatrix", "feComponentTransfer", "feComposite", "feConvolveMatrix", "feDiffuseLighting", "feDisplacementMap", "feDistantLight", "feDropShadow", "feFlood", "feFuncA", "feFuncB", "feFuncG", "feFuncR", "feGaussianBlur", "feImage", "feMerge", "feMergeNode", "feMorphology", "feOffset", "fePointLight", "feSpecularLighting", "feSpotLight", "feTile", "feTurbulence", "foreignObject", "glyphRef", "linearGradient", "radialGradient", "textPath"]
private def svgAttributes : List String := ["attributeName", "attributeType", "baseFrequency", "baseProfile", "calcMode", "clipPathUnits", "diffuseConstant", "edgeMode", "filterUnits", "glyphRef", "gradientTransform", "gradientUnits", "kernelMatrix", "kernelUnitLength", "keyPoints", "keySplines", "keyTimes", "lengthAdjust", "limitingConeAngle", "markerHeight", "markerUnits", "markerWidth", "maskContentUnits", "maskUnits", "numOctaves", "pathLength", "patternContentUnits", "patternTransform", "patternUnits", "pointsAtX", "pointsAtY", "pointsAtZ", "preserveAlpha", "preserveAspectRatio", "primitiveUnits", "refX", "refY", "repeatCount", "repeatDur", "requiredExtensions", "requiredFeatures", "specularConstant", "specularExponent", "spreadMethod", "startOffset", "stdDeviation", "stitchTiles", "surfaceScale", "systemLanguage", "tableValues", "targetX", "targetY", "textLength", "viewBox", "viewTarget", "xChannelSelector", "yChannelSelector", "zoomAndPan"]
private def canonical (adjusted : List String) (name : String) : Bool :=
  match adjusted.find? (fun value => value.toLower == name.toLower) with
  | some value => name == value
  | none => name == name.toLower

private def foreignBreakout : List String := ["b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em", "embed", "font", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span", "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var"]

private def childNamespace (context : Context) (name : Html.ElementName) : String :=
  let parent := context.parent
  let html := htmlSpace parent || (svgSpace parent && ["foreignObject", "desc", "title"].contains parent.localName) ||
    (mathSpace parent && ["mi", "mo", "mn", "ms", "mtext"].contains parent.localName && !["mglyph", "malignmark"].contains name.localName)
  if html then
    if name.localName == "svg" then namespaceUri .svg
    else if name.localName == "math" then namespaceUri .mathml
    else namespaceUri .html
  else namespaceUri parent.space

private def elementAllowed (context : Context) (name : Html.ElementName) (static : Bool) : Bool :=
  let tag := name.localName
  let parent := context.parent.localName
  elementName tag && childNamespace context name == namespaceUri name.space &&
  (if svgSpace name then canonical svgNames tag &&
    !foreignBreakout.contains tag
  else if mathSpace name then tag == tag.toLower && tag != "annotation-xml" && !foreignBreakout.contains tag
  else htmlSpace name && tag == tag.toLower &&
    !["html", "head", "body", "plaintext", "xmp", "noembed", "noframes", "frameset", "frame", "image", "isindex", "listing", "keygen", "basefont", "bgsound"].contains tag &&
    (static || !["template", "noscript"].contains tag) &&
    !(tag == "noscript" && context.ancestors.contains "noscript") &&
    (if static && tag == "template" then true else
    !(context.ancestors.contains "p" && ["address", "article", "aside", "blockquote", "div", "dl", "fieldset", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "main", "menu", "nav", "ol", "p", "pre", "section", "table", "ul"].contains tag) &&
    !(["a", "button", "form", "li", "dt", "dd", "option", "optgroup", "select", "nobr"].contains tag && context.ancestors.contains tag) &&
    !(["dt", "dd"].contains tag && context.ancestors.any (["dt", "dd"].contains ·)) &&
    !(["rb", "rtc", "rp", "rt"].contains tag && context.ancestors.any (["rb", "rtc", "rp", "rt"].contains ·)) &&
    !(["h1", "h2", "h3", "h4", "h5", "h6"].contains parent && ["h1", "h2", "h3", "h4", "h5", "h6"].contains tag) &&
    (if parent == "table" then ["caption", "colgroup", "tbody", "thead", "tfoot"].contains tag
     else if ["tbody", "thead", "tfoot"].contains parent then tag == "tr"
     else if parent == "tr" then ["td", "th"].contains tag
     else if parent == "colgroup" then tag == "col"
     else if parent == "select" then ["option", "optgroup"].contains tag
     else if parent == "optgroup" then tag == "option"
     else if parent == "option" then false
     else !["caption", "colgroup", "tbody", "thead", "tfoot", "tr", "td", "th", "col"].contains tag)))

private def serializeAttribute (context : Context) (name : Html.ElementName) (attr : Html.Attribute) :
    Except Diagnostic String := do
  let field := match attr with | .text field _ | .boolean field _ => field
  let fieldName := field.localName
  if !asciiName fieldName then throw (issue context "attr-name")
  let expectedNamespace :=
    if !htmlSpace name && ["xlink:actuate", "xlink:arcrole", "xlink:href", "xlink:role", "xlink:show", "xlink:title", "xlink:type"].contains fieldName then some "http://www.w3.org/1999/xlink"
    else if !htmlSpace name && ["xml:lang", "xml:space", "xml:base"].contains fieldName then some "http://www.w3.org/XML/1998/namespace"
    else if !htmlSpace name && ["xmlns", "xmlns:xlink"].contains fieldName then some "http://www.w3.org/2000/xmlns/"
    else none
  if field.namespaceUri != expectedNamespace then throw (issue context "attr-namespace")
  if !(if svgSpace name then canonical svgAttributes fieldName else if mathSpace name then canonical ["definitionURL"] fieldName else fieldName == fieldName.toLower) then
    throw (issue context "attr-case")
  match attr.serializedValue with
  | none => return ""
  | some value =>
    if !noNull value then throw (issue context "null-character")
    return " " ++ fieldName ++ "=\"" ++ escapeAttribute value ++ "\""

private def literalText : List (Html Msg) → Option String
  | [] => some ""
  | [.text value] => some value
  | _ => none

private def optionDefaults (fuel : Nat) (context : Context) (disabled : Bool) (view : Html Msg) :
    Except Diagnostic (List (String × Bool × Bool)) := do
  let fuel + 1 := fuel | throw (issue context "depth-limit")
  match view with
  | .element name attributes _ _ children =>
      if !htmlSpace name then throw (issue context "options-element")
      if name.localName == "option" then
        let some value := attributeValue attributes "value" | throw (issue context "options-value-attribute")
        return [(value, (attributeValue attributes "selected").isSome,
          disabled || (attributeValue attributes "disabled").isSome)]
      if name.localName != "optgroup" then throw (issue context "options-element")
      let values ← children.mapM (optionDefaults fuel context (disabled || (attributeValue attributes "disabled").isSome))
      return values.flatten
  | .fragment children => return (← children.mapM (optionDefaults fuel context disabled)).flatten
  | .located _ child => optionDefaults fuel context disabled child
  | .text value => if whitespace value then pure [] else throw (issue context "options-element")
  | _ => throw (issue context "options-element")
termination_by fuel

private def selectedDefaults (fuel : Nat) (context : Context) (attributes : List Html.Attribute)
    (children : List (Html Msg)) : Except Diagnostic (List String) := do
  let defaults := (← children.mapM (optionDefaults fuel context false)).flatten
  let selected := defaults.filter (·.2.1)
  if (attributeValue attributes "multiple").isSome then return selected.map (·.1)
  match selected.getLast? with
  | some option => return [option.1]
  | none =>
      let size := ((attributeValue attributes "size").bind String.toNat?).getD 1
      if size > 1 then return []
      return ((defaults.find? fun option => !option.2.2).map (·.1)).toList

private def properties (context : Context) (name : Html.ElementName) (attributes : List Html.Attribute)
    (values : List Html.Property) (children : List (Html Msg)) : Except Diagnostic (List Html.Attribute) := do
  let mut result := attributes
  for property in values do
    let (field, value, live) ← match property with
      | .value value => pure ("value", some value, true)
      | .checked value => pure ("checked", if value then some "" else none, true)
      | .selected value => pure ("selected", if value then some "" else none, true)
      | .disabled value => pure ("disabled", if value then some "" else none, false)
      | .readOnly value => pure ("readonly", if value then some "" else none, false)
      | .tabIndex value => pure ("tabindex", some (toString value), false)
      | .customText field value =>
          if ["id", "title", "name", "type", "placeholder", "href", "src", "action", "method", "target", "rel", "role", "className", "htmlFor"].contains field then
            pure (if field == "className" then "class" else if field == "htmlFor" then "for" else field, some value, false)
          else throw (issue context "unrepresentable-property")
      | _ => throw (issue context "unrepresentable-property")
    if live then
      if field == "value" && name.localName == "textarea" then
        if literalText children != value then throw (issue context "value-default-mismatch")
      else if field == "checked" || field == "selected" then
        if (attributeValue attributes field).isSome != value.isSome then throw (issue context "value-default-mismatch")
      else if attributeValue attributes field != value then throw (issue context "value-default-mismatch")
    else
      result := result.filter (fun attr => match attr with
        | .text name _ | .boolean name _ => name.namespaceUri.isSome || name.localName != field)
      result := result ++ [.text ⟨none, field⟩ value]
  return result

private def render (fuel : Nat) (context : Context) (view : Html Msg) (static : Bool) : Except Diagnostic String := do
  let fuel + 1 := fuel | throw (issue context "depth-limit")
  let wrap (kind : String) (values : List String) (content : String) :=
    if static then content else comment (marker kind values) ++ content ++ comment ("/web:" ++ kind)
  match view with
  | .text value =>
      if !noNull value then throw (issue context "null-character")
      if htmlSpace context.parent && ["table", "tbody", "thead", "tfoot", "tr", "colgroup"].contains context.parent.localName && !whitespace value then
        throw (issue context "table-text")
      return (if static then "" else comment "web:text") ++ escapeText value
  | .element name attributes values events children =>
      if !(Html.contentIssues name attributes values).isEmpty || events.any (fun event => !event.policy.valid) then
        throw (issue context "invalid-html")
      if !static && htmlSpace name && ["template", "noscript"].contains name.localName then
        throw (issue context "static-only-element")
      if !elementAllowed context name static then throw (issue context "element-context")
      let attributes ← properties context name attributes values children
      let names := attributes.map fun attr => match attr with | .text name _ | .boolean name _ => name.localName
      if (Html.firstDuplicate names).isSome then throw (issue context "duplicate-attr")
      let serialized ← attributes.mapM (serializeAttribute context name)
      let opening := "<" ++ name.localName ++ String.join serialized ++ ">"
      if htmlSpace name && voidElements.contains name.localName then
        if !children.isEmpty then throw (issue context "void-children")
        return opening
      let content ← if htmlSpace name && textElements.contains name.localName then do
          let some value := literalText children | throw (issue context "text-element-children")
          if !noNull value then throw (issue context "null-character")
          if ["style", "iframe"].contains name.localName then
            if value.toLower.contains ("</" ++ name.localName) || value.toList.contains '\r' then throw (issue context "raw-text-end")
            pure value
          else pure ((if name.localName == "textarea" && value.startsWith "\n" then "\n" else "") ++ escapeText value)
        else do
          let childContext := { context with parent := name, ancestors := name.localName :: context.ancestors }
          let parts ← children.mapIdxM fun index child => render fuel { childContext with path := context.path ++ [toString index] } child static
          pure (String.join parts)
      return opening ++ content ++ "</" ++ name.localName ++ ">"
  | .fragment children =>
      let parts ← children.mapIdxM fun index child => render fuel { context with path := context.path ++ [toString index] } child static
      return wrap "fragment" [] (String.join parts)
  | .conditional identity condition left right =>
      let content ← render fuel { context with path := context.path ++ [identity] } (if condition then left else right) static
      return wrap "conditional" [identity, if condition then "true" else "false"] content
  | .keyed identity children =>
      if (Html.firstDuplicate (children.map Prod.fst)).isSome then throw (issue context "duplicate-key")
      let parts ← children.mapM fun (key, child) => do
        let content ← render fuel { context with path := context.path ++ [identity, key] } child static
        return wrap "key" [key] content
      return wrap "keyed" [identity] (String.join parts)
  | .component boundary content =>
      let content ← render fuel { context with path := context.path ++ [boundary.slot, boundary.key] } content static
      return wrap "component" [boundary.slot, boundary.componentType, boundary.key] content
  | .foreign boundary _ =>
      let content ← render (Msg := Msg) fuel context (.element boundary.host boundary.attributes boundary.properties [] []) static
      return (if static then "" else comment (marker "foreign" [boundary.identity, boundary.adapter])) ++ content
  | .raw boundary =>
      unless boundary.valid do throw (issue context "raw-html-boundary")
      if boundary.server == .reject then throw (issue context "raw-html-server")
      let content ← render (Msg := Msg) fuel context (.element boundary.host boundary.attributes [] [] []) static
      return (if static then "" else comment (marker "raw" [boundary.identity])) ++ content
  | .located source content =>
      let content ← render fuel { context with source := some source } content static
      return wrap "located" [] content
  | .control binding content =>
      let .element name attributes values events children := content | throw (issue context "control-element")
      if !htmlSpace name || !["input", "textarea", "select"].contains name.localName || binding.identity.isEmpty then
        throw (issue context "control-element")
      let values ← match binding.state.snapshot.draft with
        | .text value => do
            if name.localName == "select" || (attributeValue attributes "type").map String.toLower == some "file" then
              throw (issue context "control-draft-kind")
            pure (.value value :: values)
        | .checked value => do
            if name.localName != "input" || !(["checkbox", "radio"].contains ((attributeValue attributes "type").getD "text").toLower) then
              throw (issue context "control-draft-kind")
            pure (.checked value :: values)
        | .options selected => do
            if name.localName != "select" then throw (issue context "control-draft-kind")
            if (← selectedDefaults fuel context attributes children) != selected then throw (issue context "value-default-mismatch")
            pure values
      let rendered ← render fuel context (.element name attributes values events children) static
      return (if static then "" else comment (marker "control" [binding.identity])) ++ rendered
  | .form binding content =>
      let .element name _ _ _ _ := content | throw (issue context "form-element")
      if !htmlSpace name || name.localName != "form" then throw (issue context "form-element")
      let rendered ← render fuel context content static
      return (if static then "" else comment (marker "form" [binding.identity])) ++ rendered
termination_by fuel

def html (view : Html Msg) (options : Options := {}) (context : Context := {}) : Except Diagnostic String := do
  let result ← render options.maxDepth { context with ancestors := context.parent.localName :: context.ancestors } view false
  if result.utf8ByteSize > options.maxBytes then throw ⟨"byte-limit", context.path, context.source⟩
  return result

def staticHtml (view : Html Msg) (options : Options := {}) (context : Context := {}) : Except Diagnostic String := do
  let result ← render options.maxDepth { context with ancestors := context.parent.localName :: context.ancestors } view true
  if result.utf8ByteSize > options.maxBytes then throw ⟨"byte-limit", context.path, context.source⟩
  return result

end Web.Render
