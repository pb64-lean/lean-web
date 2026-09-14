open Lean

namespace Web.Syntax

declare_syntax_cat htmlNode
declare_syntax_cat htmlField
declare_syntax_cat htmlKeyedChild

scoped syntax str : htmlNode
scoped syntax "{" term "}" : htmlNode
scoped syntax ident "[" htmlField,* "]" "{" htmlNode,* "}" : htmlNode
scoped syntax ident "{" htmlNode,* "}" : htmlNode
scoped syntax ident "[" htmlField,* "]" : htmlNode
scoped syntax ident : htmlNode
scoped syntax "section" "[" htmlField,* "]" "{" htmlNode,* "}" : htmlNode
scoped syntax "section" "{" htmlNode,* "}" : htmlNode
scoped syntax "custom" "(" term ")" "[" htmlField,* "]" "{" htmlNode,* "}" : htmlNode
scoped syntax "custom" "(" term ")" "{" htmlNode,* "}" : htmlNode
scoped syntax "fragment" "{" htmlNode,* "}" : htmlNode
scoped syntax str "=>" htmlNode : htmlKeyedChild
scoped syntax "keyed" str "{" htmlKeyedChild,* "}" : htmlNode

scoped syntax ident ":=" term : htmlField
scoped syntax "class" ":=" term : htmlField
scoped syntax "for" ":=" term : htmlField
scoped syntax "open" ":=" term : htmlField
scoped syntax "optional" ident ":=" term : htmlField
scoped syntax "prop" ident ":=" term : htmlField
scoped syntax "on" ident ":=" term : htmlField
scoped syntax "on" ident "with" term ":=" term : htmlField
scoped syntax "attr" str ":=" term : htmlField
scoped syntax "boolAttr" str ":=" term : htmlField
scoped syntax "attribute" "(" term ")" : htmlField
scoped syntax "property" "(" term ")" : htmlField
scoped syntax "event" "(" term ")" : htmlField

scoped syntax (name := htmlTerm) "html!" htmlNode : term

private def textAttributes : List String :=
  ["id", "class", "title", "name", "value", "type", "href", "src", "alt", "role", "style",
   "placeholder", "for", "action", "method", "enctype", "target", "rel", "download", "accept",
   "autocomplete", "inputmode", "pattern", "min", "max", "step", "minlength", "maxlength",
   "rows", "cols", "width", "height", "lang", "dir", "tabindex", "form", "formaction",
   "formmethod", "formenctype", "formtarget", "label", "wrap", "scope", "colspan", "rowspan"]

private def booleanAttributes : List String :=
  ["disabled", "readonly", "checked", "selected", "multiple", "required", "autofocus",
   "hidden", "open", "controls", "loop", "muted", "novalidate", "formnovalidate", "reversed"]

private def htmlElements : List String :=
  ["a", "abbr", "address", "area", "article", "aside", "audio", "b", "base", "bdi", "bdo",
   "blockquote", "body", "br", "button", "canvas", "caption", "cite", "code", "col", "colgroup",
   "data", "datalist", "dd", "del", "details", "dfn", "dialog", "div", "dl", "dt", "em",
   "embed", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4",
   "h5", "h6", "head", "header", "hgroup", "hr", "html", "i", "iframe", "img", "input",
   "ins", "kbd", "label", "legend", "li", "link", "main", "map", "mark", "menu", "meta",
   "meter", "nav", "noscript", "object", "ol", "optgroup", "option", "output", "p", "picture",
   "pre", "progress", "q", "rp", "rt", "ruby", "s", "samp", "search", "section", "select",
   "slot", "small", "source", "span", "strong", "style", "sub", "summary", "sup", "table",
   "tbody", "td", "template", "textarea", "tfoot", "th", "thead", "time", "title", "tr",
   "track", "u", "ul", "var", "video", "wbr"]

private def qualified (name : Name) : TSyntax `ident := ⟨mkIdent name⟩

private def namedElement (name : TSyntax `ident) : MacroM (TSyntax `term) := do
  let value := name.getId.toString
  if !htmlElements.contains value then
    Macro.throwErrorAt name s!"Unknown HTML element '{value}'; use custom (elementName) for an explicit extension or namespace"
  let literal := Syntax.mkStrLit value
  let html := qualified `Web.Html.Namespace.html
  let elementName := qualified `Web.Html.ElementName
  `((⟨$html, $literal⟩ : $elementName))

private def namedEvent (name : TSyntax `ident) : MacroM (TSyntax `term) := do
  let value := name.getId.toString
  if !["click", "submit", "input", "beforeInput", "change", "keyDown", "keyUp", "focus", "blur",
      "compositionStart", "compositionUpdate", "compositionEnd"].contains value then
    Macro.throwErrorAt name s!"Unknown event '{value}'; use event (binding) for an explicit extension"
  pure ⟨mkIdentFrom name (`Web.Html.EventType ++ name.getId)⟩

private def expandFields (fields : Array (TSyntax `htmlField)) :
    MacroM (Array (TSyntax `term) × Array (TSyntax `term) × Array (TSyntax `term)) := do
  let attributeText := qualified `Web.Html.Attribute.text
  let attributeBoolean := qualified `Web.Html.Attribute.boolean
  let eventBinding := qualified `Web.Html.EventBinding
  let mut attributes := #[]
  let mut properties := #[]
  let mut events := #[]
  let mut seen : List String := []
  for field in fields do
    let (category, key, value) ← match field with
      | `(htmlField| class := $value) =>
        pure ("attribute", "class", ← `($attributeText ⟨none, "class"⟩ (some $value)))
      | `(htmlField| for := $value) =>
        pure ("attribute", "for", ← `($attributeText ⟨none, "for"⟩ (some $value)))
      | `(htmlField| open := $value) =>
        pure ("attribute", "open", ← `($attributeBoolean ⟨none, "open"⟩ $value))
      | `(htmlField| $name:ident := $value) =>
        let key := name.getId.toString
        let literal := Syntax.mkStrLit key
        if booleanAttributes.contains key then
          pure ("attribute", key, ← `($attributeBoolean ⟨none, $literal⟩ $value))
        else if textAttributes.contains key then
          pure ("attribute", key, ← `($attributeText ⟨none, $literal⟩ (some $value)))
        else Macro.throwErrorAt name s!"Unknown attribute '{key}'; use attr \"name\" := value or attribute (value) for an explicit extension"
      | `(htmlField| optional $name:ident := $value) =>
        let key := name.getId.toString
        if !textAttributes.contains key then
          Macro.throwErrorAt name "Optional attributes require a known textual name"
        pure ("attribute", key, ← `($attributeText ⟨none, $(Syntax.mkStrLit key)⟩ $value))
      | `(htmlField| prop $name:ident := $value) =>
        let key := name.getId.toString
        if !["value", "checked", "selected", "disabled", "readOnly", "tabIndex"].contains key then
          Macro.throwErrorAt name s!"Unknown property '{key}'; use property (value) for an explicit extension"
        let constructor := mkIdentFrom name (`Web.Html.Property ++ name.getId)
        pure ("property", key, ← `($constructor $value))
      | `(htmlField| on $name:ident := $handler) =>
        let eventType ← namedEvent name
        pure ("event", name.getId.toString, ← `(({ eventType := $eventType, handle := $handler } : $eventBinding _)))
      | `(htmlField| on $name:ident with $policy := $handler) =>
        let eventType ← namedEvent name
        pure ("event", name.getId.toString, ← `(({ eventType := $eventType, policy := $policy, handle := $handler } : $eventBinding _)))
      | `(htmlField| attr $name:str := $value) =>
        pure ("attribute", name.getString, ← `($attributeText ⟨none, $name⟩ (some $value)))
      | `(htmlField| boolAttr $name:str := $value) =>
        pure ("attribute", name.getString, ← `($attributeBoolean ⟨none, $name⟩ $value))
      | `(htmlField| attribute ($value)) => pure ("attribute", "", value)
      | `(htmlField| property ($value)) => pure ("property", "", value)
      | `(htmlField| event ($value)) => pure ("event", "", value)
      | _ => Macro.throwErrorAt field "Unsupported HTML field"
    if key != "" then
      let identity := category ++ ":" ++ key.toLower
      if seen.contains identity then Macro.throwErrorAt field s!"Duplicate {category} '{key}'"
      seen := identity :: seen
    match category with
    | "attribute" => attributes := attributes.push value
    | "property" => properties := properties.push value
    | _ => events := events.push value
  pure (attributes, properties, events)

private def element (name : TSyntax `term) (fields : Array (TSyntax `htmlField))
    (children : Array (TSyntax `htmlNode)) : MacroM (TSyntax `term) := do
  let (attributes, properties, events) ← expandFields fields
  let children ← children.mapM fun child => `(html! $child)
  let htmlElement := qualified `Web.Html.element
  `($htmlElement $name [$attributes,*] [$properties,*] [$events,*] [$children,*])

private partial def positionAt (source : String) (stop cursor : String.Pos.Raw)
    (line column : Nat) : Nat × Nat :=
  if cursor.byteIdx >= stop.byteIdx || cursor.atEnd source then (line, column)
  else
    let character := cursor.get source
    if character == '\n' then positionAt source stop (cursor.next source) (line + 1) 0
    else positionAt source stop (cursor.next source) line (column + 1)

private def sourcePosition (stx : Syntax) : Nat × Nat :=
  match stx.getHeadInfo with
  | .original leading pos _ _ =>
      positionAt leading.str pos 0 1 0
  | _ => (0, 0)

private def sourceFile : MacroM String := do
  let context : Macro.Context ← read
  let moduleName := match context.quotContext with
    | .str (.num parentName _) "_hygCtx" => parentName
    | name => name
  pure ((moduleName.toString (escape := false)).replace "." "/" ++ ".lean")

private def elaborateHtml (node : TSyntax `htmlNode) : MacroM (TSyntax `term) := do
  let expanded ← match node with
    | `(htmlNode| $value:str) =>
      let htmlText := qualified `Web.Html.text
      `($htmlText $value)
    | `(htmlNode| {$value}) => pure value
    | `(htmlNode| $name:ident [$fields,*] {$children,*}) =>
      element (← namedElement name) fields.getElems children.getElems
    | `(htmlNode| $name:ident {$children,*}) =>
      element (← namedElement name) #[] children.getElems
    | `(htmlNode| $name:ident [$fields,*]) =>
      element (← namedElement name) fields.getElems #[]
    | `(htmlNode| $name:ident) => element (← namedElement name) #[] #[]
    | `(htmlNode| section [$fields,*] {$children,*}) =>
      let html := qualified `Web.Html.Namespace.html
      let elementName := qualified `Web.Html.ElementName
      element (← `((⟨$html, "section"⟩ : $elementName))) fields.getElems children.getElems
    | `(htmlNode| section {$children,*}) =>
      let html := qualified `Web.Html.Namespace.html
      let elementName := qualified `Web.Html.ElementName
      element (← `((⟨$html, "section"⟩ : $elementName))) #[] children.getElems
    | `(htmlNode| custom ($name) [$fields,*] {$children,*}) =>
      element name fields.getElems children.getElems
    | `(htmlNode| custom ($name) {$children,*}) =>
      element name #[] children.getElems
    | `(htmlNode| fragment {$children,*}) =>
      let children ← children.getElems.mapM fun child => `(html! $child)
      let htmlFragment := qualified `Web.Html.fragment
      `($htmlFragment [$children,*])
    | `(htmlNode| keyed $identity:str {$entries,*}) =>
      let mut seen : List String := []
      let mut pairs := #[]
      for entry in entries.getElems do
        let `(htmlKeyedChild| $key:str => $child) := entry | Macro.throwErrorAt entry "Unsupported keyed child"
        if seen.contains key.getString then Macro.throwErrorAt key s!"Duplicate key '{key.getString}'"
        seen := key.getString :: seen
        pairs := pairs.push (← `(($key, html! $child)))
      let htmlKeyed := qualified `Web.Html.keyed
      `($htmlKeyed $identity [$pairs,*])
    | _ => Macro.throwErrorAt node "Unsupported HTML syntax"
  let file := Syntax.mkStrLit (← sourceFile)
  let position := sourcePosition node
  let line := Syntax.mkNumLit (toString position.1)
  let column := Syntax.mkNumLit (toString position.2)
  let htmlLocated := qualified `Web.Html.located
  `($htmlLocated ⟨$file, $line, $column⟩ $expanded)

macro_rules
  | `(html! $node:htmlNode) => elaborateHtml node

end Web.Syntax
