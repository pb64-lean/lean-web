import Css.Css
import CssFixture.Names

open Web.Css

namespace Web.Integration.CssFixture

private def accent : Variable Color := .named "--accent"
private def registered : Variable Color := .named "--registered-color"
private def byId (name : String) : Selector := .id (.named name)

def styles : Stylesheet := [
  .page [{ pseudos := [.first] }] [marginTop (px 12)],
  .page [{ name := some "chapter", pseudos := [.left] }] [marginLeft (px 24)],
  rule (.pseudo "root") [customProperty accent.name (hexColor "25816d")],
  rule (.type "body") [margin (all (px 0))],
  .layerOrder ["foundation", "theme"],
  .layer "foundation" [
    rule card.selector [color red, padding (all (px 2))],
    rule (byId "ordering") [important (color red)]
  ],
  .layer "theme" [
    rule card.selector [color accent.reference, padding (all (px 4))],
    rule (byId "ordering") [important (color green)]
  ],
  rule (byId "grid") [
    display .block, display .grid,
    extension "display" (.ident "unsupported-layout-value"),
    width (px 320), gap (px 10),
    gridTemplateColumns (repeatTracks 2 #[fr 1])
  ],
  rule (byId "named-grid") [
    display .grid, width (px 320), gap (px 10),
    gridTemplateColumns (.concat #[.lineNames #["content-start"],
      tracks #[px 80], .lineNames #["middle"], tracks #[fr 1], .lineNames #["content-end"]])
  ],
  rule (byId "named-grid-child") [
    gridColumn (.between (.named "middle") (.named "content-end")), height (px 10)
  ],
  rule (byId "named-subgrid") [
    display .grid, gridColumn (.between (.named "content-start") (.named "content-end")),
    gridTemplateColumns (.concat #[.subgrid, .lineNames #["local-start"],
      .lineNames #[], .lineNames #["local-end"]])
  ],
  rule (byId "named-subgrid-child") [
    gridColumn (.between (.named "middle") (.named "local-end")), height (px 10)
  ],
  rule (byId "named-repeat") [
    display .grid, width (px 320), gap (px 10),
    gridTemplateColumns ((Tracks.concat #[.lineNames #["column"], tracks #[fr 1],
      .lineNames #["column-end"]]).repeated 2)
  ],
  rule (byId "named-repeat-child") [
    gridColumn (.between (.namedIndex "column" 2) (.namedIndex "column-end" 2)), height (px 10)
  ],
  rule (byId "ordering") [
    padding (all (px 10)), paddingLeft (px 3),
    padding (axes (px 12) (px 14)), paddingLeft (px 7)
  ],
  rule (.compound [card.selector, .nthChild 0 2]) [fontWeight 700],
  rule (.compound [card.selector, .attribute {
    name := "data-state", matcher := some (.equal, "active"), sensitivity := .insensitive
  }]) [backgroundColor (hexColor "e8f0e5")],
  rule (.compound [byId "compound", .has [.type "span"]]) [border (stroke (px 2) .solid blue)],
  rule (.descendant (byId "compound") (.where_ [.type "span"])) [color green],
  rule (.descendant (byId "compound") (.is [.type "span", .type "strong"])) [color blue],
  rule (.compound [byId "generated", .pseudoElement "before"]) [content "hello\";color:red"],
  rule (byId "image") [
    width (px 32), height (px 32),
    backgroundImage #[.asset (.named "mark")]
  ],
  .fontFace {family := "Fixture Sans", sources := [.local "Arial", .local "Liberation Sans"]},
  rule (byId "font") [fontFamily #[.named "Fixture Sans", .generic .sansSerif]],
  rule (byId "motion") [
    animation #[{name := .named "turn", duration := seconds 2, timing := .linear, iterationCount := .infinite}],
    width (px 20), height (px 20)
  ],
  .keyframes (.named "turn") [Keyframe.to [transform #[.rotate (deg 360)]]],
  rule (byId "container") [
    extension "container-type" (.ident "inline-size"), width (px 200)],
  .container none (.feature "width" .greaterEqual (px 150).value) [
    rule (byId "container-child") [color green]
  ],
  .scope { root := some [byId "scope-root"], limit := some [byId "scope-limit"] } [
    rule (.className (.named "scope-target")) [color blue]
  ],
  .property {
    name := registered.name
    grammar := .color
    inherits := false
    initialValue := some red.value
  },
  .property {
    name := .named "--registered-length", grammar := .length, inherits := false,
    initialValue := some ((px 6).scale 2).value },
  .property {
    name := .named "--registered-round", grammar := .length, inherits := false,
    initialValue := some (Numeric.round (px 23) (px 10)).value },
  .property {
    name := .named "--registered-mod", grammar := .length, inherits := false,
    initialValue := some ((px (-18)).mod (px 5)).value },
  .property {
    name := .named "--registered-rem", grammar := .length, inherits := false,
    initialValue := some ((px (-18)).rem (px 5)).value },
  .property {
    name := .named "--registered-pi", grammar := .number, inherits := false,
    initialValue := some (.function "round" [.ident "pi"]) },
  .property {
    name := .named "--registered-hypot", grammar := .length, inherits := false,
    initialValue := some ((px 3).hypot [px 4]).value },
  .property {
    name := .named "--registered-sin", grammar := .number, inherits := false,
    initialValue := some ((deg 90).sin).value },
  .property {
    name := .named "--registered-relative", grammar := .color, inherits := false,
    initialValue := some (Color.relativeRgb red).value },
  .property {
    name := .named "--registered-time", grammar := .time, inherits := false,
    initialValue := some ((seconds 2).divide 4).value },
  .property {
    name := .named "--registered-transform", grammar := .transformFunction, inherits := false,
    initialValue := some (.function "rotate" [(deg 90).value]) },
  .property {
    name := .named "--registered-named", grammar := .color, inherits := false,
    initialValue := some (.ident "rebeccapurple") },
  .property {
    name := .named "--registered-oklch", grammar := .color, inherits := false,
    initialValue := some (.function "oklch" [.space [.number 0.7,
      .number 0.1, .number 40]]) },
  .property {
    name := .named "--registered-mix", grammar := .color, inherits := false,
    initialValue := some (.function "color-mix" [.space [.ident "in", .ident "srgb"],
      .ident "red", .ident "blue"]) },
  .property {
    name := .named "--registered-gradient", grammar := .image, inherits := false,
    initialValue := some (.function "linear-gradient" [.ident "red", .ident "blue"]) },
  .property {
    name := .named "--registered-identifier", grammar := .customIdent, inherits := false,
    initialValue := some (.ident "--brand") },
  .property {
    name := .named "--registered-keyword", grammar := .keyword "Brand", inherits := false,
    initialValue := some (.ident "Brand") },
  rule (byId "registered-length") [
    width ((Variable.named "--registered-length" : Variable Length).reference),
    customProperty (.named "--registered-length") (Value.ident "invalid")],
  rule (byId "insets") [position .relative, width (px 100), height (px 100), scrollMarginTop (px 16)],
  rule (byId "inset-child") [position .absolute, insetTop (px 12), insetRight (px 13),
    insetBottom (px 14), insetLeft (px 15)],
  rule (byId "registered") [
    customProperty registered.name (Value.ident "not-a-color"), color registered.reference],
  rule (.compound [byId "part-host", .part ["label"]]) [color (hexColor "7b2cbf")],
  rule (.compound [byId "part-host", .part ["label"], .pseudo "hover"]) [color blue],
  rule (.compound [byId "part-host", .part ["label"], .not [.pseudo "disabled"], .pseudo "focus"])
    [color green],
  rule (byId "starting-style") [
    opacity 1, transition #[{ property := "opacity", duration := seconds 10 }]],
  .startingStyle [rule (byId "starting-style") [opacity 0]],
  .supports (.and (.declaration (display .grid)) (.selector (.has [.type "span"]))) [
    rule (byId "grid") [minHeight (px 40)],
    .media (.maxWidth (px 400)) [rule (byId "grid") [gridTemplateColumns (tracks #[fr 1])]]
  ],
  .media (.and (.maxWidth (px 400)) .reducedMotion) [
    rule (byId "motion") [animationDuration (milliseconds 1)]
  ]
]

end Web.Integration.CssFixture
