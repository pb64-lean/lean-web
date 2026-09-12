import Css.Css
import CssFixture.Names

open Web.Css

namespace Web.Integration.CssFixture

private def accent : Variable Color := .named "--accent"
private def byId (name : String) : Selector := .id (.named name)

def styles : Stylesheet := [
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
  .supports (.and (.declaration (display .grid)) (.selector (.has [.type "span"]))) [
    rule (byId "grid") [minHeight (px 40)],
    .media (.maxWidth (px 400)) [rule (byId "grid") [gridTemplateColumns (tracks #[fr 1])]]
  ],
  .media (.and (.maxWidth (px 400)) .reducedMotion) [
    rule (byId "motion") [animationDuration (milliseconds 1)]
  ]
]

end Web.Integration.CssFixture
