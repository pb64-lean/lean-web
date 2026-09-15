import Css.Selectors

open Web.Css

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def rendered (selector : Selector) (expected : String) : IO Unit := do
  let actual ← match selector.render with
    | .ok result => pure result
    | .error error => throw (IO.userError error)
  ensure (actual == expected) s!"Selector mismatch: {actual} != {expected}"

private def item : Selector := (ClassName.named "item").selector

def main : IO Unit := do
  rendered (.compound [.type "button", item, .pseudo "hover"]) "button.item:hover"
  rendered (.descendant (.id (.named "panel")) item) "#panel .item"
  rendered (.child item (.type "a")) ".item > a"
  rendered (.adjacent item (.type "a")) ".item + a"
  rendered (.sibling item (.type "a")) ".item ~ a"
  rendered (.className (.named "1:a")) ".\\31 \\:a"
  rendered (.attribute ⟨"data-state", some (.equal, "a\"b"), .insensitive⟩)
    "[data-state=\"a\\\"b\" i]"
  rendered (.attribute ⟨"disabled", none, .default⟩) "[disabled]"
  rendered (.is [item, .id (.named "special")]) ":is(.item, #special)"
  rendered (.where_ [item]) ":where(.item)"
  rendered (.not [.pseudo "disabled"]) ":not(:disabled)"
  rendered (.has [.relative .child item]) ":has( > .item)"
  rendered (.nthChild 2 1) ":nth-child(2n+1)"
  rendered (.nthLastChild (-1) 3) ":nth-last-child(-n+3)"
  rendered (.nthOfType 0 2) ":nth-of-type(2)"
  rendered (.nthLastOfType 1 (-2)) ":nth-last-of-type(n-2)"
  rendered (.lang "en-US") ":lang(\"en-US\")"
  rendered (.dir true) ":dir(rtl)"
  rendered (.compound [item, .pseudoElement "before"]) ".item::before"
  rendered (.compound [item, .part ["label", "icon"]]) ".item::part(label icon)"
  rendered (.compound [item, .part ["button"], .pseudo "hover", .pseudo "focus"])
    ".item::part(button):hover:focus"
  rendered (.compound [.part ["button"], .not [.pseudo "disabled"], .pseudoElement "before"])
    "::part(button):not(:disabled)::before"
  rendered (.extensionPseudo "state-ready") ":state-ready"
  rendered (.extensionPseudoFunction "state" [.ident "ready"]) ":state(ready)"
  rendered (.extensionPseudoSelectorFunction "host" [item]) ":host(.item)"
  rendered (.extensionPseudoElement "highlight-name") "::highlight-name"
  rendered (.extensionPseudoElementFunction "highlight" [.ident "search-result"])
    "::highlight(search-result)"
  rendered (.extensionPseudoElementSelectorFunction "slotted" [item]) "::slotted(.item)"
  rendered (.vendorPseudoElement "-webkit-progress-bar") "::-webkit-progress-bar"
  ensure ((Selector.list [item, .type "a"]).toOption == some ".item, a") "Selector order changed"
  for bad in [Selector.compound [], .is [], .where_ [], .not [], .has [],
      .compound [item, .type "button"], .compound [item, .child item item],
      .compound [.pseudoElement "before", item], .child (.pseudoElement "before") item,
      .is [.pseudoElement "before"], .has [.has [item]], .relative .child item,
      .pseudo "made-up", .pseudoElement "-webkit-progress-bar", .vendorPseudo "hover",
      .compound [.part ["button"], item], .compound [.part ["button"], .nthChild 2 0],
      .compound [.part ["button"], .pseudo "first-child"],
      .compound [.part ["button"], .part ["label"]],
      .part [], .part [""], .extensionPseudoFunction "state" [],
      .extensionPseudoSelectorFunction "host" [], .extensionPseudoElementFunction "highlight" [],
      .extensionPseudoElementSelectorFunction "slotted" [], .extensionPseudo "",
      .attribute ⟨"disabled", none, .insensitive⟩,
      .className (.named "two classes"), .id (.named "")] do
    ensure (!bad.render.isOk) "Invalid selector accepted"
