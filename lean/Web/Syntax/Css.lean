import Css.Model

open Lean

namespace Web.Syntax

declare_syntax_cat cssEntry

scoped syntax ident ":=" term : cssEntry
scoped syntax ident "(" term ")" : cssEntry
scoped syntax ident "(" term ")" "{" sepBy(cssEntry, ";", ";", allowTrailingSep) "}" : cssEntry
scoped syntax "startingStyle" "{" sepBy(cssEntry, ";", ";", allowTrailingSep) "}" : cssEntry
scoped syntax "include" "(" term ")" : cssEntry
scoped syntax (name := cssTerm) "css!" "{" sepBy(cssEntry, ";", ";", allowTrailingSep) "}" : term

private def expandDeclarations (fields : Array (TSyntax `cssEntry)) :
    MacroM (Array (TSyntax `term)) :=
  fields.mapM fun field => withRef field do
    match field with
    | `(cssEntry| $name:ident := $value) =>
        let property := mkIdentFrom name (`Web.Css ++ name.getId)
        `(Web.Css.Property.set $property $value)
    | `(cssEntry| $kind:ident ($value)) =>
        if kind.getId != `declaration then
          Macro.throwErrorAt kind "Expected declaration (value) or property := value"
        pure value
    | _ => Macro.throwErrorAt field "Expected a CSS declaration"

private def elaborateCss (nodes : Array (TSyntax `cssEntry)) : MacroM (TSyntax `term) := do
  let chunks ← nodes.mapM fun node => withRef node do
    match node with
    | `(cssEntry| startingStyle {$children;*}) =>
        `([Web.Css.Rule.startingStyle (css! {$children;*})])
    | `(cssEntry| include ($rules)) => pure rules
    | `(cssEntry| $kind:ident ($value) {$children;*}) =>
        match kind.getId with
        | `rule =>
            let declarations ← expandDeclarations children.getElems
            `([Web.Css.rule $value [$declarations,*]])
        | `selectors =>
            let declarations ← expandDeclarations children.getElems
            `([Web.Css.Rule.style $value [$declarations,*]])
        | `media => `([Web.Css.Rule.media $value (css! {$children;*})])
        | `supports => `([Web.Css.Rule.supports $value (css! {$children;*})])
        | `layer => `([Web.Css.Rule.layer $value (css! {$children;*})])
        | `container => `([Web.Css.Rule.container none $value (css! {$children;*})])
        | `scope => `([Web.Css.Rule.scope $value (css! {$children;*})])
        | _ => Macro.throwErrorAt kind "Expected rule, selectors, media, supports, layer, container, or scope"
    | `(cssEntry| $kind:ident ($value)) =>
        if kind.getId == `property then `([Web.Css.Rule.property $value])
        else Macro.throwErrorAt kind "Expected property (registration) or include (rules)"
    | _ => Macro.throwErrorAt node "Expected a CSS rule or include (rules)"
  `((List.flatten [$chunks,*] : Web.Css.Stylesheet))

macro_rules
  | `(css! {$nodes;*}) => elaborateCss nodes.getElems

end Web.Syntax
