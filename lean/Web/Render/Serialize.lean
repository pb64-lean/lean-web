import Html.Map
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
    | '>' => "&gt;"
    | '"' => "&quot;"
    | '\'' => "&#39;"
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

private def ancestorInScope (context : Context) (names boundaries : List String) : Bool :=
  ((context.ancestors.takeWhile fun name => !(boundaries ++ ["applet", "caption", "html",
    "table", "td", "th", "marquee", "object", "template", "foreignObject", "desc", "title",
    "mi", "mo", "mn", "ms", "mtext", "annotation-xml"]).contains name).any names.contains)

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
    !(["a", "button", "form", "option", "optgroup", "select", "nobr"].contains tag && context.ancestors.contains tag) &&
    !(tag == "li" && ancestorInScope context ["li"] ["ol", "ul", "menu"]) &&
    !(["dt", "dd"].contains tag && ancestorInScope context ["dt", "dd"] ["dl"]) &&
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

def staticAttributes (name : Html.ElementName) (attributes : List Html.Attribute)
    (context : Context := {}) : Except Diagnostic String := do
  if !(Html.contentIssues name attributes [] (runtimeUrls := false)).isEmpty then throw (issue context "invalid-html")
  let names := attributes.map fun attr => match attr with
    | .text field _ | .boolean field _ => field.localName
  if (Html.firstDuplicate names).isSome then throw (issue context "duplicate-attr")
  return String.join (← attributes.mapM (serializeAttribute context name))

private def literalText : List (Html Msg) → Option String
  | [] => some ""
  | [.text value] => some value
  | _ => none

private def setAttribute (attributes : List Html.Attribute) (field : String)
    (value : Option String) : List Html.Attribute :=
  attributes.filter (fun attr => match attr with
    | .text name _ | .boolean name _ => name.namespaceUri.isSome || name.localName != field) ++
    [.text ⟨none, field⟩ value]

private def optionText (fuel : Nat) (view : Html Msg) : String :=
  match fuel with
  | 0 => ""
  | fuel + 1 => match view with
    | .text text => text
    | .element _ _ _ _ children | .fragment children =>
        String.join (children.map (optionText fuel))
    | .conditional _ condition left right => optionText fuel (if condition then left else right)
    | .keyed _ children => String.join (children.map fun child => optionText fuel child.2)
    | .component _ child | .located _ child => optionText fuel child
    | _ => ""

private def optionValue (fuel : Nat) (attributes : List Html.Attribute)
    (properties : List Html.Property) (children : List (Html Msg)) : String :=
  let value := properties.foldl (fun current property => match property with
    | .value value => some value
    | _ => current) (attributeValue attributes "value")
  match value with
  | some value => value
  | none =>
    let text := String.join (children.map (optionText fuel))
    String.intercalate " " ((text.split fun character =>
      character == ' ' || character == '\t' || character == '\n' || character == '\r' ||
        character == '\x0c').toList.map (·.toString) |>.filter (!·.isEmpty))

private def selectedChildren (fuel : Nat) (selected : List String) (view : Html Msg) : Html Msg :=
  match fuel with
  | 0 => view
  | fuel + 1 => match view with
    | .element name attributes values events children =>
        if htmlSpace name && name.localName == "option" then
          let present := selected.contains (optionValue fuel attributes values children)
          .element name (setAttribute attributes "selected" (if present then some "" else none))
            (values.filter fun value => match value with
              | .selected _ | .customBoolean "defaultSelected" _ => false
              | _ => true) events children
        else .element name attributes values events (children.map (selectedChildren fuel selected))
    | .fragment children => .fragment (children.map (selectedChildren fuel selected))
    | .conditional identity condition left right =>
        .conditional identity condition (selectedChildren fuel selected left) (selectedChildren fuel selected right)
    | .keyed identity children =>
        .keyed identity (children.map fun (key, child) => (key, selectedChildren fuel selected child))
    | .component boundary child => .component boundary (selectedChildren fuel selected child)
    | .located source child => .located source (selectedChildren fuel selected child)
    | _ => view

private def hasSelectedOption (fuel : Nat) (view : Html Msg) : Bool :=
  match fuel with
  | 0 => false
  | fuel + 1 => match view with
    | .element name attributes _ _ children =>
        if htmlSpace name && name.localName == "option" then
          (attributeValue attributes "selected").isSome
        else children.any (hasSelectedOption fuel)
    | .fragment children => children.any (hasSelectedOption fuel)
    | .conditional _ condition left right => hasSelectedOption fuel (if condition then left else right)
    | .keyed _ children => children.any fun (_, child) => hasSelectedOption fuel child
    | .component _ child | .located _ child => hasSelectedOption fuel child
    | _ => false

private def selectedOptions (fuel : Nat) (attributes : List Html.Attribute)
    (selected : List String) (children : List (Html Msg)) : List (Html Msg) :=
  let children := children.map (selectedChildren fuel selected)
  if (attributeValue attributes "multiple").isSome || children.any (hasSelectedOption fuel) then children
  else .element ⟨.html, "option"⟩ [
    .text ⟨none, "data-web-empty-selection"⟩ (some ""),
    .text ⟨none, "value"⟩ (some ""),
    .boolean ⟨none, "selected"⟩ true,
    .boolean ⟨none, "disabled"⟩ true,
    .boolean ⟨none, "hidden"⟩ true] [] [] [] :: children

private def properties (fuel : Nat) (context : Context) (name : Html.ElementName) (attributes : List Html.Attribute)
    (values : List Html.Property) (children : List (Html Msg)) : Except Diagnostic (List Html.Attribute × List (Html Msg)) := do
  let mut result := attributes
  let mut children := children
  let defaults := values.filter fun value => match value with
    | .customText "defaultValue" _ | .customBoolean "defaultChecked" _ | .customBoolean "defaultSelected" _ => true
    | _ => false
  let values := defaults ++ values.filter (fun value => match value with
    | .customText "defaultValue" _ | .customBoolean "defaultChecked" _ | .customBoolean "defaultSelected" _ => false
    | _ => true)
  for property in values do
    let (field, value, live) ← match property with
      | .value value => pure ("value", some value, true)
      | .checked value => pure ("checked", if value then some "" else none, true)
      | .selected value => pure ("selected", if value then some "" else none, true)
      | .disabled value => pure ("disabled", if value then some "" else none, false)
      | .readOnly value => pure ("readonly", if value then some "" else none, false)
      | .tabIndex value => pure ("tabindex", some (toString value), false)
      | .customText "defaultValue" value =>
          if !htmlSpace name || !["input", "textarea"].contains name.localName then
            throw (issue context "unrepresentable-property")
          pure ("value", some value, true)
      | .customBoolean "defaultChecked" value =>
          if !htmlSpace name || name.localName != "input" then throw (issue context "unrepresentable-property")
          pure ("checked", if value then some "" else none, true)
      | .customBoolean "defaultSelected" value =>
          if !htmlSpace name || name.localName != "option" then throw (issue context "unrepresentable-property")
          pure ("selected", if value then some "" else none, true)
      | .customText field value =>
          if ["id", "title", "name", "type", "placeholder", "href", "src", "action", "method", "target", "rel", "role", "className", "htmlFor"].contains field then
            pure (if field == "className" then "class" else if field == "htmlFor" then "for" else field, some value, false)
          else throw (issue context "unrepresentable-property")
      | _ => throw (issue context "unrepresentable-property")
    if live && field == "value" && name.localName == "textarea" then
      children := [.text (value.getD "")]
    else if live && field == "value" && name.localName == "select" then
      children := selectedOptions fuel result [value.getD ""] children
    else result := setAttribute result field value
  return (result, children)

structure Markup where
  private chunks : List String

private def Markup.text (value : String) : Markup := ⟨[value]⟩
private def Markup.concat (parts : List Markup) : Markup :=
  ⟨parts.flatMap Markup.chunks⟩
private def Markup.startsWithLF (value : Markup) : Bool :=
  ((value.chunks.find? (!·.isEmpty)).getD "").startsWith "\n"

def Markup.byteSize (value : Markup) : Nat :=
  value.chunks.foldl (fun total part => total + part.utf8ByteSize) 0

def Markup.toString (value : Markup) : String := String.join value.chunks

def Markup.writeTo [Monad m] (value : Markup) (emit : String → m Unit) : m Unit :=
  value.chunks.forM emit

private def render (resolveRaw : Html.Raw.Boundary → Except String (Html Empty))
    (resolveForeign : Html.ForeignBoundary → Codec.Value → Except String (Option (Html Empty)))
    (fuel : Nat) (context : Context) (view : Html Msg) (static : Bool) : Except Diagnostic Markup := do
  let fuel + 1 := fuel | throw (issue context "depth-limit")
  let wrap (kind : String) (values : List String) (content : Markup) :=
    if static then content else Markup.concat [Markup.text (comment (marker kind values)),
      content, Markup.text (comment ("/web:" ++ kind))]
  match view with
  | .text value =>
      if !noNull value then throw (issue context "null-character")
      if htmlSpace context.parent && ["table", "tbody", "thead", "tfoot", "tr", "colgroup"].contains context.parent.localName && !whitespace value then
        throw (issue context "table-text")
      return Markup.text ((if static then "" else comment "web:text") ++ escapeText value)
  | .element name attributes values events children =>
      if !(Html.contentIssues name attributes values (runtimeUrls := false)).isEmpty || events.any (fun event => !event.policy.valid) then
        throw (issue context "invalid-html")
      if !static && htmlSpace name && ["template", "noscript"].contains name.localName then
        throw (issue context "static-only-element")
      if !elementAllowed context name static then throw (issue context "element-context")
      let (attributes, children) ← properties fuel context name attributes values children
      let names := attributes.map fun attr => match attr with | .text name _ | .boolean name _ => name.localName
      if (Html.firstDuplicate names).isSome then throw (issue context "duplicate-attr")
      let serialized ← attributes.mapM (serializeAttribute context name)
      let opening := "<" ++ name.localName ++ String.join serialized ++ ">"
      if htmlSpace name && voidElements.contains name.localName then
        if !children.isEmpty then throw (issue context "void-children")
        return Markup.text opening
      let content ← if htmlSpace name && textElements.contains name.localName then do
          let some value := literalText children | throw (issue context "text-element-children")
          if !noNull value then throw (issue context "null-character")
          if ["style", "iframe"].contains name.localName then
            if value.toLower.contains ("</" ++ name.localName) || value.toList.contains '\r' then throw (issue context "raw-text-end")
            pure (Markup.text value)
          else pure (Markup.text ((if name.localName == "textarea" && value.startsWith "\n" then "\n" else "") ++ escapeText value))
        else do
          let childContext := { context with parent := name, ancestors := name.localName :: context.ancestors }
          let parts ← children.mapIdxM fun index child => render resolveRaw resolveForeign fuel { childContext with path := context.path ++ [toString index] } child static
          pure (Markup.concat parts)
      let initialLF := if static && htmlSpace name && name.localName == "pre" && content.startsWithLF
        then "\n" else ""
      return Markup.concat [Markup.text (opening ++ initialLF), content, Markup.text ("</" ++ name.localName ++ ">")]
  | .fragment children =>
      let parts ← children.mapIdxM fun index child => render resolveRaw resolveForeign fuel { context with path := context.path ++ [toString index] } child static
      return wrap "fragment" [] (Markup.concat parts)
  | .conditional identity condition left right =>
      let content ← render resolveRaw resolveForeign fuel { context with path := context.path ++ [identity] } (if condition then left else right) static
      return wrap "conditional" [identity, if condition then "true" else "false"] content
  | .keyed identity children =>
      if (Html.firstDuplicate (children.map Prod.fst)).isSome then throw (issue context "duplicate-key")
      let parts ← children.mapM fun (key, child) => do
        let content ← render resolveRaw resolveForeign fuel { context with path := context.path ++ [identity, key] } child static
        return wrap "key" [key] content
      return wrap "keyed" [identity] (Markup.concat parts)
  | .component boundary content =>
      let content ← render resolveRaw resolveForeign fuel { context with path := context.path ++ [boundary.slot, boundary.key] } content static
      return wrap "component" [boundary.slot, boundary.componentType, boundary.key] content
  | .foreign boundary binding =>
      let server ← (resolveForeign boundary binding.props).mapError fun _ => issue context "foreign-server-content"
      let children := server.toList.map (fun content => content.map Empty.elim)
      let content ← render (Msg := Msg) resolveRaw resolveForeign fuel context (.element boundary.host boundary.attributes boundary.properties [] children) true
      return Markup.concat [Markup.text (if static then "" else comment (marker "foreign" [boundary.identity, boundary.adapter])), content]
  | .raw boundary =>
      unless boundary.valid do throw (issue context "raw-html-boundary")
      if boundary.server == .reject then throw (issue context "raw-html-server")
      let children ← if boundary.server == .render then do
        let content ← (resolveRaw boundary).mapError fun _ => issue context "raw-html-server-content"
        pure [content]
      else pure []
      let content ← render resolveRaw resolveForeign fuel context (.element boundary.host boundary.attributes [] [] children) true
      return Markup.concat [Markup.text (if static then "" else comment (marker "raw" [boundary.identity])), content]
  | .located source content =>
      let content ← render resolveRaw resolveForeign fuel { context with source := some source } content static
      return wrap "located" [] content
  | .control binding content =>
      let .element name attributes values events children := content | throw (issue context "control-element")
      if !binding.surface.validHost name || binding.identity.isEmpty then
        throw (issue context "control-element")
      if binding.surface != .native then
        unless values.isEmpty && children.isEmpty do throw (issue context "editable-owned-content")
        let initial : String × List (Html Msg) ← match binding.surface, binding.state.snapshot.draft with
          | .plainEditable, .text text => pure ("plaintext-only", [.text text])
          | .richEditable policy, .markup text => do
              let boundary : Html.Raw.Boundary := {
                identity := binding.identity
                host := name
                source := policy.source text
                server := .render
              }
              let content ← (resolveRaw boundary).mapError fun _ => issue context "raw-html-server-content"
              pure ("true", [content.map Empty.elim])
          | _, _ => throw (issue context "control-draft-kind")
        let (mode, children) := initial
        if attributes.any (fun attr => match attr with
            | .text name _ | .boolean name _ => name.localName.toLower == "contenteditable") then
          throw (issue context "editable-owned-content")
        let attributes := Html.Attribute.text ⟨none, "contenteditable"⟩ (some mode) :: attributes
        let rendered ← render resolveRaw resolveForeign fuel context (.element name attributes [] events children) true
        return Markup.concat [Markup.text (if static then "" else comment (marker "control" [binding.identity])), rendered]
      let values := values.filter fun value => match value with
        | .value _ | .checked _ | .selected _ => false
        | _ => true
      let (values, children) ← match binding.state.snapshot.draft with
        | .markup _ => throw (issue context "control-draft-kind")
        | .text value => do
            if name.localName == "select" || (attributeValue attributes "type").map String.toLower == some "file" then
              throw (issue context "control-draft-kind")
            pure (.value value :: values, children)
        | .checked value => do
            if name.localName != "input" || !(["checkbox", "radio"].contains ((attributeValue attributes "type").getD "text").toLower) then
              throw (issue context "control-draft-kind")
            pure (.checked value :: values, children)
        | .options selected => do
            if name.localName != "select" then throw (issue context "control-draft-kind")
            pure (values, selectedOptions fuel attributes selected children)
        | .files files => do
            if name.localName != "input" || (attributeValue attributes "type").map String.toLower != some "file" then
              throw (issue context "control-draft-kind")
            unless files.isEmpty do throw (issue context "file-control-server-selection")
            pure (values, children)
      let rendered ← render resolveRaw resolveForeign fuel context (.element name attributes values events children) static
      return Markup.concat [Markup.text (if static then "" else comment (marker "control" [binding.identity])), rendered]
  | .form binding content =>
      let .element name _ _ _ _ := content | throw (issue context "form-element")
      if !htmlSpace name || name.localName != "form" then throw (issue context "form-element")
      let rendered ← render resolveRaw resolveForeign fuel context content static
      return Markup.concat [Markup.text (if static then "" else comment (marker "form" [binding.identity])), rendered]
termination_by fuel

def htmlChunks (view : Html Msg) (options : Options := {}) (context : Context := {}) : Except Diagnostic Markup := do
  let result ← render options.rawHtml options.foreignHtml options.maxDepth { context with ancestors := context.parent.localName :: context.ancestors } view false
  if result.byteSize > options.maxBytes then throw ⟨"byte-limit", context.path, context.source⟩
  return result

def staticHtmlChunks (view : Html Msg) (options : Options := {}) (context : Context := {}) : Except Diagnostic Markup := do
  let result ← render options.rawHtml options.foreignHtml options.maxDepth { context with ancestors := context.parent.localName :: context.ancestors } view true
  if result.byteSize > options.maxBytes then throw ⟨"byte-limit", context.path, context.source⟩
  return result

def html (view : Html Msg) (options : Options := {}) (context : Context := {}) : Except Diagnostic String :=
  (htmlChunks view options context).map Markup.toString

def staticHtml (view : Html Msg) (options : Options := {}) (context : Context := {}) : Except Diagnostic String :=
  (staticHtmlChunks view options context).map Markup.toString

end Web.Render
