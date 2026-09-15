import Css.Properties

open Web.Css

example : True := by
  fail_if_success have := scrollMarginTop (percent 10)
  fail_if_success have := scrollMargin (all (percent 10))
  fail_if_success have := width red
  fail_if_success have := width (seconds 1)
  fail_if_success have := width (fr 1)
  fail_if_success have := padding (all (seconds 1))
  fail_if_success have := alignItems .spaceBetween
  fail_if_success have := transform #[Transform.rotate (px 2)]
  fail_if_success have := minmax (fr 1) (fr 2)
  fail_if_success have := minmax (px 1) (fitTrack (px 2))
  fail_if_success have := autoFillTracks GridBound.auto (fr 1)
  trivial

private def assertCss (label : String) (declaration : Declaration) (expected : String) : IO Unit := do
  match declaration.render with
  | .error message => throw (IO.userError (label ++ ": " ++ message))
  | .ok actual => unless actual == expected do
      throw (IO.userError (label ++ ": expected " ++ expected ++ ", got " ++ actual))

private def assertInvalid (label : String) (declaration : Declaration) : IO Unit := do
  match declaration.render with
  | .error _ => pure ()
  | .ok actual => throw (IO.userError (label ++ ": unexpectedly emitted " ++ actual))

private def mainTests : IO Unit := do
  assertCss "physical top inset" (insetTop (px 12)) "top:12px;"
  assertCss "physical right inset" (insetRight (px 13)) "right:13px;"
  assertCss "physical bottom inset" (insetBottom (px 14)) "bottom:14px;"
  assertCss "physical left inset" (insetLeft (px 15)) "left:15px;"
  assertCss "scroll margins" (scrollMargin (axes (px 12) (px 15))) "scroll-margin:12px 15px;"
  assertCss "typed width" (width (px 236)) "width:236px;"
  assertCss "percentage height" (height (percent 100)) "height:100%;"
  assertCss "automatic size" (width .auto) "width:auto;"
  assertCss "unbounded maximum" (maxWidth .none) "max-width:none;"
  assertCss "flex layout" (display .flex) "display:flex;"
  assertCss "space distribution" (justifyContent .spaceBetween) "justify-content:space-between;"
  assertCss "safe alignment" (alignItems .safeCenter) "align-items:safe center;"
  assertCss "negative margin" (margin (axes (px (-4)) .auto)) "margin:-4px auto;"
  assertCss "padding edges" (padding (sides (px 34) (px 17) (px 19))) "padding:34px 17px 19px;"
  assertCss "logical spacing" (paddingInline (axes (px 4) (px 8))) "padding-inline:4px 8px;"
  assertCss "fixed inset" (inset (edges (px 0) .auto (px 0) (px 0))) "inset:0px auto 0px 0px;"
  assertCss "border shorthand" (border (stroke (px 1.5) .solid (hexColor "e4e8e2")))
    "border:1.5px solid #e4e8e2;"
  assertCss "border color shorthand" (borderColor (hexColor "ffffff")) "border-color:#ffffff;"
  assertCss "border none resets omitted width" (border .none) "border:medium none currentColor;"
  assertCss "outline none resets omitted width" (outline .none) "outline:medium none currentColor;"
  assertCss "font family escaping" (fontFamily #[.named "A\"B", .generic .sansSerif])
    "font-family:\"A\\\"B\", sans-serif;"
  assertCss "font shorthand" (font { families := #[.generic .serif], size := px 16, lineHeight := 1.5, weight := 600 }) "font:normal 600 16px / 1.5 serif;"
  assertCss "CSS-wide keyword" (cssWide font .inherit) "font:inherit;"
  assertCss "CSS-wide revert layer" (cssWide display .revertLayer) "display:revert-layer;"
  assertCss "importance" (important (animationDuration (milliseconds 0.01)))
    "animation-duration:0.01ms!important;"
  assertCss "color variable" (backgroundColor ((Variable.named "--accent" : Variable Color).reference
      (some (hexColor "25816d")))) "background-color:var(--accent, #25816d);"
  assertCss "custom property" (customProperty (.named "--width") (px 14)) "--width:14px;"
  assertCss "grid fraction" (gridTemplateColumns (tracks #[fr 1.5, fr 1]))
    "grid-template-columns:1.5fr 1fr;"
  assertCss "repeated tracks" (gridTemplateColumns (repeatTracks 4 #[fr 1]))
    "grid-template-columns:repeat(4, 1fr);"
  assertCss "bounded tracks" (gridTemplateColumns (tracks #[minmax (px 0) (fr 1)]))
    "grid-template-columns:minmax(0px, 1fr);"
  assertCss "named grid tracks" (gridTemplateColumns (.concat #[
      .lineNames #["content-start", "sidebar-end"], tracks #[fr 1], .lineNames #["content-end"]]))
    "grid-template-columns:[content-start sidebar-end] 1fr [content-end];"
  assertCss "named repeated tracks" (gridTemplateRows (.concat #[
      tracks #[px 20], (Tracks.concat #[.lineNames #["row"], tracks #[fr 1], .lineNames #["end"]]).repeated 2]))
    "grid-template-rows:20px repeat(2, [row] 1fr [end]);"
  assertCss "named subgrid" (gridTemplateColumns (.concat #[
      .subgrid, .lineNames #["start"], .lineNames #[], .lineNames #["end"]]))
    "grid-template-columns:subgrid [start] [] [end];"
  assertCss "repeated subgrid names" (gridTemplateRows (.concat #[
      .subgrid, (Tracks.lineNames #["row"]).repeated 3]))
    "grid-template-rows:subgrid repeat(3, [row]);"
  assertCss "escaped grid line name" (gridTemplateColumns (.concat #[
      .lineNames #["content]end"], tracks #[fr 1]]))
    "grid-template-columns:[content\\]end] 1fr;"
  assertCss "bracket extension value" (extension "grid-template-columns"
      (.space [.brackets [.ident "start"], (fr 1).value, .brackets [.ident "end"]]))
    "grid-template-columns:[start] 1fr [end];"
  assertInvalid "reserved repeated track name" (gridTemplateColumns (.concat #[
    tracks #[fr 1], (Tracks.concat #[.lineNames #["SPAN"], tracks #[fr 1]]).repeated 2]))
  assertInvalid "reserved default track name" (gridTemplateColumns (.concat #[
    .lineNames #["default"], tracks #[fr 1]]))
  assertInvalid "empty track line name" (gridTemplateColumns (.concat #[
    .lineNames #[""], tracks #[fr 1]]))
  assertInvalid "negative named track" (gridTemplateColumns (.concat #[
    .lineNames #["start"], tracks #[fr (-1)]]))
  assertInvalid "zero subgrid name repetition" (gridTemplateColumns (.concat #[
    .subgrid, (Tracks.lineNames #["row"]).repeated 0]))
  assertCss "transform functions" (transform #[.skewY (deg (-21)), .translateX (percent (-50))])
    "transform:skewY(-21deg) translateX(-50%);"
  assertCss "empty transforms" (transform #[]) "transform:none;"
  assertCss "backdrop filter" (backdropFilter #[.blur (px 2)]) "backdrop-filter:blur(2px);"
  assertCss "shadow" (boxShadow #[shadow (px (-12)) (px 0) (px 50) (px 0) (hexColor "1b332a16")])
    "box-shadow:-12px 0px 50px 0px #1b332a16;"
  assertCss "animation" (animation #[{ name := .named "spin", duration := seconds 0.8, timing := .linear, iterationCount := .infinite }])
    "animation:0.8s linear 0s infinite normal none running spin;"
  assertCss "transition with negative delay" (transition #[{ property := "transform", duration := seconds 0.2, timing := .ease, delay := seconds (-0.1) }])
    "transition:transform 0.2s ease -0.1s;"
  assertCss "stepped easing" (animationTimingFunction (.steps 3 .jumpNone))
    "animation-timing-function:steps(3, jump-none);"
  assertCss "reset text decoration" (textDecoration .none) "text-decoration:none;"
  assertCss "line through text" (textDecoration .lineThrough) "text-decoration:line-through;"
  assertCss "styled text decoration" (textDecoration { line := .underline, style := .wavy, color := red })
    "text-decoration:underline wavy rgba(255, 0, 0, 1);"
  assertCss "quoted content" (content "a; } b") "content:\"a; } b\";"
  assertCss "vendor extension" (extension "-webkit-tap-highlight-color" (toValue transparent))
    "-webkit-tap-highlight-color:transparent;"
  assertCss "background gradient" (background (linearGradient (deg 90)
      #[{ color := red, position := some (percent 0) }, { color := blue, position := some (percent 100) }]))
    "background:linear-gradient(90deg, rgba(255, 0, 0, 1) 0%, rgba(0, 0, 255, 1) 100%);"
  assertInvalid "gradient without stops" (backgroundImage #[linearGradient (deg 90) #[]])
  assertInvalid "gradient with one stop" (background (linearGradient (deg 90) #[red]))
  assertInvalid "layered gradient with one stop" (background (backgroundLayers
    #[{ image := repeatingLinearGradient (deg 90) #[red] }]))
  assertInvalid "negative layered background size" (background (backgroundLayers
    #[{ size := BackgroundSize.axes (px (-1)) .auto }]))
  assertInvalid "radial gradient with one stop" (background (radialGradient .center #[blue]))
  assertInvalid "negative width" (width (px (-1)))
  assertInvalid "none width" (width .none)
  assertInvalid "automatic maximum" (maxWidth .auto)
  assertInvalid "negative padding" (padding (edges (px 1) (px 2) (px (-3)) (px 4)))
  assertInvalid "too many logical sides" (paddingInline (edges (px 1) (px 2) (px 3) (px 4)))
  assertInvalid "negative font weight" (fontWeight (number (-1)))
  assertInvalid "large font weight" (fontWeight 1001)
  assertInvalid "negative radius" (borderRadius (px (-1)))
  assertInvalid "negative shadow blur" (boxShadow #[shadow (px 0) (px 0) (px (-1)) (px 0) black])
  assertInvalid "negative filter" (filter #[.brightness (-1)])
  assertInvalid "zero grid repetition" (gridTemplateColumns (repeatTracks 0 #[fr 1]))
  assertInvalid "negative repeated fraction" (gridTemplateColumns (repeatTracks 2 #[fr (-1)]))
  assertInvalid "negative grid minimum" (gridTemplateColumns (tracks #[minmax (px (-1)) (fr 1)]))
  assertInvalid "multiple column gaps" (columnGap (Gap.axes (px 1) (px 2)))
  assertCss "grid auto flow" (gridAutoFlow .columnDense) "grid-auto-flow:column dense;"
  assertCss "grid placement" (gridColumn (GridPlacement.between 2 (.index (-1)))) "grid-column:2 / -1;"
  assertCss "grid span" (gridRow (.span 2)) "grid-row:span 2;"
  assertInvalid "zero grid line" (gridColumnStart 0)
  assertInvalid "zero grid span" (gridRow (.span 0))
  assertInvalid "reserved grid line name" (gridColumnStart (.named "auto"))
  assertInvalid "reserved default placement name" (gridColumnStart (.named "default"))
  assertCss "SVG pointer hit behavior" (pointerEvents .visiblePainted) "pointer-events:visiblePainted;"
  assertInvalid "negative duration" (animationDuration (seconds (-1)))
  assertInvalid "invalid easing" (transitionTimingFunction (.cubicBezier (-1) 0 1 1))
  assertInvalid "too few steps" (transitionTimingFunction (.steps 1 .jumpNone))
  assertInvalid "reserved animation name" (animation #[{ name := .named "none" }])
  assertInvalid "invalid custom name" (customProperty (.named "accent") red)
  assertInvalid "bad color" (color (hexColor "xyz"))
  let assetDeclaration := backgroundImage #[Image.asset (.named "hero")]
  assertInvalid "missing asset" assetDeclaration
  match assetDeclaration.render (fun _ => .ok "/assets/hero.svg") with
  | .ok actual => unless actual == "background-image:url(\"/assets/hero.svg\");" do
      throw (IO.userError actual)
  | .error message => throw (IO.userError message)

def main : IO Unit := mainTests
