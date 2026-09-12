import Lean
import Html.Model

open Lean Elab Term

namespace Web.Syntax

declare_syntax_cat htmlNode
declare_syntax_cat htmlField
declare_syntax_cat htmlKeyedChild

scoped syntax str : htmlNode
scoped syntax "{" term "}" : htmlNode
scoped syntax ident "[" htmlField,* "]" "{" htmlNode,* "}" : htmlNode
scoped syntax "section" "[" htmlField,* "]" "{" htmlNode,* "}" : htmlNode
scoped syntax "custom" "(" term ")" "[" htmlField,* "]" "{" htmlNode,* "}" : htmlNode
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

private def namedElement (name : TSyntax `ident) : TermElabM (TSyntax `term) := do
  let value := name.getId.toString
  if !htmlElements.contains value then
    throwErrorAt name "Unknown HTML element '{value}'; use custom (elementName) for an explicit extension or namespace"
  let literal := Syntax.mkStrLit value
  `((⟨Web.Html.Namespace.html, $literal⟩ : Web.Html.ElementName))

private def namedEvent (name : TSyntax `ident) : TermElabM (TSyntax `term) := do
  let value := name.getId.toString
  if !["click", "submit", "input", "beforeInput", "change", "keyDown", "keyUp", "focus", "blur",
      "compositionStart", "compositionUpdate", "compositionEnd"].contains value then
    throwErrorAt name "Unknown event '{value}'; use event (binding) for an explicit extension"
  pure ⟨mkIdentFrom name (`Web.Html.EventType ++ name.getId)⟩

private def expandFields (fields : Array (TSyntax `htmlField)) :
    TermElabM (Array (TSyntax `term) × Array (TSyntax `term) × Array (TSyntax `term)) := do
  let mut attributes := #[]
  let mut properties := #[]
  let mut events := #[]
  let mut seen : List String := []
  for field in fields do
    let (category, key, value) ← match field with
      | `(htmlField| class := $value) =>
        pure ("attribute", "class", ← `(Web.Html.Attribute.text ⟨none, "class"⟩ (some $value)))
      | `(htmlField| for := $value) =>
        pure ("attribute", "for", ← `(Web.Html.Attribute.text ⟨none, "for"⟩ (some $value)))
      | `(htmlField| open := $value) =>
        pure ("attribute", "open", ← `(Web.Html.Attribute.boolean ⟨none, "open"⟩ $value))
      | `(htmlField| $name:ident := $value) =>
        let key := name.getId.toString
        let literal := Syntax.mkStrLit key
        if booleanAttributes.contains key then
          pure ("attribute", key, ← `(Web.Html.Attribute.boolean ⟨none, $literal⟩ $value))
        else if textAttributes.contains key then
          pure ("attribute", key, ← `(Web.Html.Attribute.text ⟨none, $literal⟩ (some $value)))
        else throwErrorAt name "Unknown attribute '{key}'; use attr \"name\" := value or attribute (value) for an explicit extension"
      | `(htmlField| optional $name:ident := $value) =>
        let key := name.getId.toString
        if !textAttributes.contains key then
          throwErrorAt name "Optional attributes require a known textual name"
        pure ("attribute", key, ← `(Web.Html.Attribute.text ⟨none, $(Syntax.mkStrLit key)⟩ $value))
      | `(htmlField| prop $name:ident := $value) =>
        let key := name.getId.toString
        if !["value", "checked", "selected", "disabled", "readOnly", "tabIndex"].contains key then
          throwErrorAt name "Unknown property '{key}'; use property (value) for an explicit extension"
        let constructor := mkIdentFrom name (`Web.Html.Property ++ name.getId)
        pure ("property", key, ← `($constructor $value))
      | `(htmlField| on $name:ident := $handler) =>
        let eventType ← namedEvent name
        pure ("event", name.getId.toString, ← `(({ eventType := $eventType, handle := $handler } : Web.Html.EventBinding _)))
      | `(htmlField| on $name:ident with $policy := $handler) =>
        let eventType ← namedEvent name
        pure ("event", name.getId.toString, ← `(({ eventType := $eventType, policy := $policy, handle := $handler } : Web.Html.EventBinding _)))
      | `(htmlField| attr $name:str := $value) =>
        pure ("attribute", name.getString, ← `(Web.Html.Attribute.text ⟨none, $name⟩ (some $value)))
      | `(htmlField| boolAttr $name:str := $value) =>
        pure ("attribute", name.getString, ← `(Web.Html.Attribute.boolean ⟨none, $name⟩ $value))
      | `(htmlField| attribute ($value)) => pure ("attribute", "", value)
      | `(htmlField| property ($value)) => pure ("property", "", value)
      | `(htmlField| event ($value)) => pure ("event", "", value)
      | _ => throwUnsupportedSyntax
    if key != "" then
      let identity := category ++ ":" ++ key.toLower
      if seen.contains identity then throwErrorAt field "Duplicate {category} '{key}'"
      seen := identity :: seen
    match category with
    | "attribute" => attributes := attributes.push value
    | "property" => properties := properties.push value
    | _ => events := events.push value
  pure (attributes, properties, events)

private def element (name : TSyntax `term) (fields : Array (TSyntax `htmlField))
    (children : Array (TSyntax `htmlNode)) : TermElabM (TSyntax `term) := do
  let (attributes, properties, events) ← expandFields fields
  let children ← children.mapM fun child => `(html! $child)
  `(Web.Html.element $name [$attributes,*] [$properties,*] [$events,*] [$children,*])

@[term_elab htmlTerm] def elaborateHtml : TermElab := fun stx expectedType => do
  let `(html! $node) := stx | throwUnsupportedSyntax
  let expanded ← match node with
    | `(htmlNode| $value:str) => `(Web.Html.text $value)
    | `(htmlNode| {$value}) => pure value
    | `(htmlNode| $name:ident [$fields,*] {$children,*}) =>
      element (← namedElement name) fields.getElems children.getElems
    | `(htmlNode| section [$fields,*] {$children,*}) =>
      element (← `((⟨Web.Html.Namespace.html, "section"⟩ : Web.Html.ElementName))) fields.getElems children.getElems
    | `(htmlNode| custom ($name) [$fields,*] {$children,*}) =>
      element name fields.getElems children.getElems
    | `(htmlNode| fragment {$children,*}) =>
      let children ← children.getElems.mapM fun child => `(html! $child)
      `(Web.Html.fragment [$children,*])
    | `(htmlNode| keyed $identity:str {$entries,*}) =>
      let mut seen : List String := []
      let mut pairs := #[]
      for entry in entries.getElems do
        let `(htmlKeyedChild| $key:str => $child) := entry | throwUnsupportedSyntax
        if seen.contains key.getString then throwErrorAt key "Duplicate key '{key.getString}'"
        seen := key.getString :: seen
        pairs := pairs.push (← `(($key, html! $child)))
      `(Web.Html.keyed $identity [$pairs,*])
    | _ => throwUnsupportedSyntax
  let file := Syntax.mkStrLit (← getFileName)
  let position := (← getFileMap).toPosition (node.raw.getPos?.getD 0)
  let line := Syntax.mkNumLit (toString position.line)
  let column := Syntax.mkNumLit (toString position.column)
  let located ← `(Web.Html.located ⟨$file, $line, $column⟩ $expanded)
  withRef node <| elabTerm located expectedType

end Web.Syntax
