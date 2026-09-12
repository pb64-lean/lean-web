import Lean
import Css.Model

open Lean Elab Term

namespace Web.Syntax

declare_syntax_cat cssEntry

scoped syntax ident ":=" term : cssEntry
scoped syntax ident "(" term ")" : cssEntry
scoped syntax ident "(" term ")" "{" sepBy(cssEntry, ";", ";", allowTrailingSep) "}" : cssEntry
scoped syntax "include" "(" term ")" : cssEntry
scoped syntax (name := cssTerm) "css!" "{" sepBy(cssEntry, ";", ";", allowTrailingSep) "}" : term

private def expandDeclarations (fields : Array (TSyntax `cssEntry)) :
    TermElabM (Array (TSyntax `term)) :=
  fields.mapM fun field => withRef field do
    match field with
    | `(cssEntry| $name:ident := $value) =>
        let property := mkIdentFrom name (`Web.Css ++ name.getId)
        `(Web.Css.Property.set $property $value)
    | `(cssEntry| $kind:ident ($value)) =>
        if kind.getId != `declaration then
          throwErrorAt kind "Expected declaration (value) or property := value"
        pure value
    | _ => throwErrorAt field "Expected a CSS declaration"

@[term_elab cssTerm] def elaborateCss : TermElab := fun stx expectedType => do
  let `(css! {$nodes;*}) := stx | throwUnsupportedSyntax
  let chunks ← nodes.getElems.mapM fun node => withRef node do
    match node with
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
        | _ => throwErrorAt kind "Expected rule, selectors, media, supports, or layer"
    | `(cssEntry| include ($rules)) => pure rules
    | _ => throwErrorAt node "Expected a CSS rule or include (rules)"
  let expanded ← `((List.flatten [$chunks,*] : Web.Css.Stylesheet))
  withRef stx <| elabTerm expanded expectedType

end Web.Syntax
