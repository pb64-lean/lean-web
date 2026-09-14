import Css.Css

open Web.Css

namespace Web.Examples.Counter

private def c (name : String) : Selector := (.named name : ClassName).selector
private def muted : Color := (Variable.named "--ink-muted" : Variable Color).reference
private def line : Color := (Variable.named "--line" : Variable Color).reference
private def mint : Color := (Variable.named "--mint" : Variable Color).reference
private def danger : Color := (Variable.named "--danger" : Variable Color).reference
private def pageWidth : LengthPercentage := (px 1120 : LengthPercentage).min [percent 100 - px 40]
private def mono : Array FontFamily := #[.generic .uiMonospace, .named "SFMono-Regular", .named "Menlo", .generic .monospace]
private def hover (selector : Selector) : Selector :=
  .compound ((match selector with | .compound parts => parts | _ => [selector]) ++ [.pseudo "hover", .not [.pseudo "disabled"]])

def styles : Stylesheet := [
  rule (.pseudo "root") [
    colorScheme .dark, color (hexColor "ecf4f1"), background (hexColor "07110f"),
    fontFamily #[.named "Inter", .generic .uiSansSerif, .generic .systemUi, .named "-apple-system", .named "BlinkMacSystemFont", .named "Segoe UI", .generic .sansSerif],
    fontSynthesis .none,
    customProperty (.named "--ink-muted") (hexColor "91a9a1"),
    customProperty (.named "--line") (hexColor "1d3530"),
    customProperty (.named "--mint") (hexColor "65e6b7"),
    customProperty (.named "--danger") (hexColor "ff9c8d")
  ],
  rule .universal [boxSizing .borderBox],
  rule (.type "html") [minWidth (px 320), scrollBehavior .smooth],
  rule (.type "body") [margin (all (px 0)), minHeight (vh 100),
    backgroundImage #[
      radialGradient ⟨percent 12, percent 12⟩ #[⟨rgba 60 174 137 0.12, none⟩, ⟨transparent, some (rem 34)⟩],
      linearGradient (deg 180) #[⟨hexColor "07110f", none⟩, ⟨hexColor "091512", some (percent 70)⟩, ⟨hexColor "07110f", none⟩]]],
  .style [.type "button", .type "input"] [cssWide font .inherit],
  rule (.type "button") [cssWide color .inherit],
  rule (c "site-header") [width pageWidth, margin (axes (px 0) .auto), padding (axes (px 26) (px 0)),
    display .flex, alignItems .center, justifyContent .spaceBetween, borderBottom (stroke (px 1) .solid line)],
  rule (c "brand") [display .inlineFlex, gap (px 10), alignItems .center, cssWide color .inherit,
    fontWeight 750, letterSpacing (em (-0.02)), textDecoration .none],
  rule (c "brand-mark") [display .grid, width (px 32), height (px 32), placeItems .center,
    color (hexColor "07110f"), background mint, borderRadius (px 9),
    fontFamily #[.named "Georgia", .generic .serif], fontSize (px 21)],
  .style [c "build-tag", c "eyebrow"] [color mint, fontSize (rem 0.72), fontWeight 800,
    letterSpacing (em 0.14), textTransform .uppercase],
  rule (.type "main") [width pageWidth, margin (axes (px 0) .auto)],
  rule (c "hero") [padding (sides ((px 72).clamp (vw 10) (px 132)) (px 0) (px 64))],
  rule (.descendant (c "hero") (c "eyebrow")) [margin (sides (px 0) (px 0) (px 20))],
  rule (.type "h1") [maxWidth (px 920), margin (all (px 0)), color (hexColor "f5fbf8"),
    fontSize ((rem 3).clamp (vw 7) (rem 6.6)), lineHeight 0.94, letterSpacing (em (-0.065))],
  rule (.descendant (.type "h1") (.type "span")) [color muted],
  rule (c "lede") [maxWidth (px 680), margin (sides (px 32) (px 0) (px 0)), color (hexColor "b3c5bf"),
    fontSize ((rem 1.05).clamp (vw 2) (rem 1.25)), lineHeight 1.65],
  rule (.type "code") [padding (axes (em 0.08) (em 0.3)), color (hexColor "c4f8e4"),
    background (rgba 101 230 183 0.09), borderRadius (px 5), fontFamily mono, fontSize (em 0.9)],
  rule (c "runtime-state") [display .flex, gap (px 10), alignItems .center, marginTop (px 34), color muted, fontSize (rem 0.9)],
  rule (c "indicator") [width (px 9), height (px 9), background mint, borderRadius (percent 50),
    boxShadow #[shadow (px 0) (px 0) (px 0) (px 5) (rgba 101 230 183 0.1)]],
  rule (c "workspace") [display .grid, gridTemplateColumns (tracks #[minmax (px 0) (fr 1.35), minmax (px 300) (fr 0.8)]),
    gap (px 20), paddingBottom (px 80)],
  .style [c "counter-card", c "inspection"] [
    backgroundImage #[linearGradient (deg 145) #[⟨rgba 18 38 32 0.96, none⟩, ⟨rgba 11 25 21 0.96, none⟩]],
    border (stroke (px 1) .solid line), borderRadius (px 24),
    boxShadow #[shadow (px 0) (px 28) (px 80) (px 0) (rgba 0 0 0 0.22)]],
  rule (c "counter-card") [padding (all ((px 24).clamp (vw 5) (px 48)))],
  rule (c "inspection") [padding (all (px 28))],
  rule (c "card-heading") [display .flex, gap (px 20), alignItems .flexStart, justifyContent .spaceBetween],
  rule (.descendant (c "card-heading") (c "eyebrow")) [margin (sides (px 0) (px 0) (px 9))],
  rule (.type "h2") [margin (all (px 0)), fontSize (rem 1.35), letterSpacing (em (-0.025))],
  rule (c "secondary") [padding (axes (px 8) (px 14)), background transparent,
    border (stroke (px 1) .solid (hexColor "345047")), borderRadius (px 9), cursor .pointer],
  rule (hover (c "secondary")) [borderColor (all mint)],
  rule (c "count") [display .block, maxWidth (percent 100), margin (sides ((px 54).clamp (vw 8) (px 90)) (px 0) (px 4)),
    overflow .hidden, color (hexColor "f4fcf9"), fontSize ((rem 4.5).clamp (vw 12) (rem 9)),
    extension "font-variant-numeric" (.ident "tabular-nums"), fontWeight 760, letterSpacing (em (-0.075)), lineHeight 0.9, textOverflow .ellipsis],
  rule (c "summary") [margin (sides (px 18) (px 0) (px 42)), color muted],
  rule (c "controls") [display .grid, gridTemplateColumns (tracks #[fr 1, fr 1]), gap (px 12)],
  rule (c "action") [display .flex, minHeight (px 62), gap (px 10), alignItems .center, justifyContent .center,
    background (hexColor "172b25"), border (stroke (px 1) .solid (hexColor "29433b")), borderRadius (px 13), cursor .pointer, fontWeight 700],
  rule (.descendant (c "action") (.compound [.type "span", .pseudo "first-child"])) [fontSize (rem 1.45), lineHeight 1],
  rule (hover (c "action")) [background (hexColor "1b342c"), borderColor (all (hexColor "42675c"))],
  rule (.compound [c "action", c "primary"]) [color (hexColor "07110f"), background mint, borderColor (all mint)],
  rule (hover (.compound [c "action", c "primary"])) [background (hexColor "7cf0c5")],
  .style [.compound [.type "button", .pseudo "focus-visible"], .compound [.type "input", .pseudo "focus-visible"]]
    [outline (stroke (px 3) .solid (hexColor "d0ffed")), outlineOffset (px 3)],
  .style [.compound [.type "button", .pseudo "disabled"], .compound [.type "input", .pseudo "disabled"]] [cursor .wait, opacity 0.42],
  rule (c "step-control") [display .flex, alignItems .center, justifyContent .spaceBetween, marginTop (px 22), color muted, fontSize (rem 0.9)],
  rule (.descendant (c "step-control") (.type "input")) [width (px 104), padding (axes (px 10) (px 12)),
    color (hexColor "ecf4f1"), background (hexColor "091612"), border (stroke (px 1) .solid (hexColor "345047")), borderRadius (px 9), textAlign .right],
  rule (c "error") [margin (sides (px 18) (px 0) (px 0)), color danger],
  rule (.descendant (c "inspection") (.type "dl")) [margin (axes (px 34) (px 0))],
  rule (.descendant (c "inspection") (.descendant (.type "dl") (.type "div"))) [display .grid,
    gridTemplateColumns (tracks #[px 108, minmax (px 0) (fr 1)]), gap (px 12), padding (axes (px 13) (px 0)), borderBottom (stroke (px 1) .solid line)],
  rule (.descendant (c "inspection") (.type "dt")) [color muted],
  rule (.descendant (c "inspection") (.type "dd")) [margin (all (px 0)), overflowWrap .anywhere, color (hexColor "dbe8e3"), fontFamily mono, fontSize (rem 0.86)],
  rule (c "trace") [marginTop (px 30)],
  rule (.descendant (c "trace") (.type "h3")) [margin (sides (px 0) (px 0) (px 14)), fontSize (rem 0.9)],
  rule (.descendant (c "trace") (.type "ol")) [maxHeight (px 132), margin (all (px 0)), paddingLeft (px 24), overflow .auto,
    color muted, fontFamily mono, fontSize (rem 0.8), lineHeight 1.7],
  rule (.type "footer") [width pageWidth, margin (axes (px 0) .auto), padding (sides (px 28) (px 0) (px 48)),
    color (hexColor "6f8980"), borderTop (stroke (px 1) .solid line), fontSize (rem 0.84)],
  .media (.maxWidth (px 760)) [
    rule (c "workspace") [gridTemplateColumns (tracks #[fr 1])],
    rule (c "hero") [paddingTop (px 64)], rule (c "build-tag") [display .none]],
  .media .reducedMotion [rule (.type "html") [scrollBehavior .auto]]
]

end Web.Examples.Counter
