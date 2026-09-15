import Css.Css

open Web.Css

private def expect (actual : Except String String) (expected : String) : IO Unit := do
  match actual with
  | .ok value => unless value == expected do throw (IO.userError s!"Expected {expected}, received {value}")
  | .error message => throw (IO.userError message)

private def rejected (actual : Except String String) : IO Unit := do
  match actual with
  | .error _ => pure ()
  | .ok value => throw (IO.userError s!"Unexpected CSS: {value}")

def main : IO Unit := do
  let item : ClassName := .named "item"
  let sheet : Stylesheet := [
    .layerOrder ["reset", "components"],
    .layer "components" [rule item.selector [color red, color blue]],
    rule item.selector [cssWide color .revertLayer],
    rule item.selector [important (color green)]]
  expect sheet.render "@layer reset,components;\n@layer components{.item{color:rgba(255, 0, 0, 1);color:rgba(0, 0, 255, 1);}}\n.item{color:revert-layer;}\n.item{color:rgba(0, 128, 0, 1)!important;}\n"
  expect (MediaQuery.and .screen (.maxWidth (px 600))).render "screen and ((max-width:600px))"
  expect (MediaQuery.or .print .screen).render "print, screen"
  expect (MediaQuery.and .dark .reducedMotion).render
    "((prefers-color-scheme:dark)) and ((prefers-reduced-motion:reduce))"
  expect (MediaQuery.and .screen (.or .dark .reducedMotion)).render
    "screen and (((prefers-color-scheme:dark)) or ((prefers-reduced-motion:reduce)))"
  rejected (MediaQuery.and .dark .screen).render
  rejected (MediaQuery.minWidth (px (-1))).render
  expect (Supports.and (.declaration (display .grid)) (.selector (.has [.className item]))).render
    "((display:grid)) and (selector(:has(.item)))"
  rejected (Supports.declaration (important (display .grid))).render
  expect (Rule.keyframes (.named "pulse") [Keyframe.from [opacity 0], Keyframe.to [opacity 1]]).render
    "@keyframes pulse{0%{opacity:0;}100%{opacity:1;}}"
  rejected (Rule.keyframes (.named "pulse") [⟨[101], []⟩]).render
  rejected (Rule.keyframes (.named "none") []).render
  rejected (Rule.keyframes (.named "pulse") [Keyframe.to [important (opacity 1)]]).render
  rejected (Rule.layerOrder []).render
  rejected (Rule.layer "initial" []).render
  rejected (Rule.layer "a..b" []).render
  rejected (Rule.style [] []).render
  let face : FontFace := { family := "Example Sans", sources := [.asset (.named "font") (some .woff2)], weight := some (100, 900) }
  rejected face.render
  expect (face.render (fun _ => pure "fonts/example.woff2"))
    "@font-face{font-family:\"Example Sans\";src:url(\"fonts/example.woff2\") format(\"woff2\");font-display:swap;font-weight:100 900;}"
  rejected ({ face with weight := some (900, 100) }).render
  rejected ({ face with sources := [] }).render
  let content := ClassName.named "content"
  let boundary := ClassName.named "boundary"
  expect (Rule.container (some "card")
      (.and (.feature "inline-size" .greaterEqual (.dimension 30 "rem"))
        (.style (customProperty (.named "--ready") (Value.ident "true"))))
      [rule content.selector [display .grid]]).render
    "@container card ((inline-size >= 30rem)) and (style(--ready:true)){.content{display:grid;}}"
  expect (Rule.scope { root := some [content.selector], limit := some [boundary.selector] }
      [rule (.part ["label"]) [color red]]).render
    "@scope (.content) to (.boundary){::part(label){color:rgba(255, 0, 0, 1);}}"
  expect (Rule.property {
      name := .named "--accent"
      grammar := .alternatives [.type "color", .keyword "transparent"]
      inherits := false
      initialValue := some (.hexColor "336699")
    }).render
    "@property --accent{syntax:\"<color> | transparent\";inherits:false;initial-value:#336699;}"
  expect (Rule.property {
      name := .named "--anything", grammar := .universal, inherits := true
    }).render "@property --anything{syntax:\"*\";inherits:true;}"
  expect (Rule.property {
      name := .named "--spacing"
      grammar := .alternatives [
        (PropertySyntax.Component.type "length").oneOrMore,
        (PropertySyntax.Component.keyword "auto").commaList]
      inherits := false
      initialValue := some (.dimension 0 "px")
    }).render
    "@property --spacing{syntax:\"<length>+ | auto#\";inherits:false;initial-value:0px;}"
  expect (Rule.startingStyle [rule content.selector [opacity 0]]).render
    "@starting-style{.content{opacity:0;}}"
  expect (Rule.atRuleStatement "namespace"
      [.ident "svg", .url "https://www.w3.org/2000/svg"]).render
    "@namespace svg url(\"https://www.w3.org/2000/svg\");"
  expect (Rule.page [] [extension "size" (.ident "a4")]).render "@page{size:a4;}"
  expect (Rule.page [{ pseudos := [.first] }, { name := some "chapter", pseudos := [.left] }]
      [marginTop (px 12)] [{ box := .bottomCenter, declarations := [Web.Css.content "Page"] }]).render
    "@page :first,chapter:left{margin-top:12px;@bottom-center{content:\"Page\";}}"
  expect (Rule.page [{ name := some "unsafe:first", pseudos := [.right, .blank] }] []).render
    "@page unsafe\\:first:right:blank{}"
  rejected (Rule.page [{}] []).render
  expect (Rule.atRuleDeclarations "page" [.ident "chapter"] [extension "size" (.ident "a4")]).render
    "@page chapter{size:a4;}"
  expect (Rule.atRuleRules "future-layout" [.ident "compact"]
      [rule content.selector [display .block]]).render
    "@future-layout compact{.content{display:block;}}"
  rejected (Rule.container (some "none") (.feature "width" .greater (px 10).value) []).render
  rejected (Rule.scope { root := some [] } []).render
  rejected (Rule.property {
    name := .named "--length", grammar := .type "length", inherits := false }).render
  rejected (Rule.property {
    name := .named "--bad", grammar := .components [],
    inherits := false, initialValue := some (.dimension 0 "px") }).render
  rejected (Rule.property {
    name := .named "--transform",
    grammar := .single PropertySyntax.Component.transformList.oneOrMore,
    inherits := false, initialValue := some (.ident "none") }).render
  rejected (Rule.property {
    name := .named "--wrong-color", grammar := .color,
    inherits := false, initialValue := some (.dimension 1 "px") }).render
  rejected (Rule.property {
    name := .named "--relative", grammar := .length,
    inherits := false, initialValue := some (.dimension 1 "em") }).render
  rejected (Rule.property {
    name := .named "--unknown", grammar := .type "future-type",
    inherits := false, initialValue := some (.ident "value") }).render
  rejected (Rule.property {
    name := .named "--reserved", grammar := .keyword "initial",
    inherits := false, initialValue := some (.ident "initial") }).render
  expect (Rule.property {
    name := .named "--angles"
    grammar := .single PropertySyntax.Component.angle.commaList
    inherits := false
    initialValue := some (.comma [.dimension 90 "deg", .dimension 1 "turn"])
  }).render "@property --angles{syntax:\"<angle>#\";inherits:false;initial-value:90deg, 1turn;}"
  let registration (grammar : PropertySyntax) (value : Value) :=
    Rule.property { name := .named "--value", grammar, inherits := false, initialValue := some value }
  expect (registration .universal (.brackets [.ident "start", .brackets []])).render
    "@property --value{syntax:\"*\";inherits:false;initial-value:[start []];}"
  expect (registration .length ((px 3).scale 2).value).render
    "@property --value{syntax:\"<length>\";inherits:false;initial-value:calc((3px * 2));}"
  expect (registration .length ((px 12).divide 3).value).render
    "@property --value{syntax:\"<length>\";inherits:false;initial-value:calc((12px / 3));}"
  for value in [(px 1 + px 2).value, ((px 1).max [px 2, px 3]).value,
      (Numeric.clamp (px 1) ((px 2).scale 3) (px 8)).value,
      (Numeric.round (px 23) (px 10)).value,
      .function "round" [(px 23).value, (px 10).value]] do
    unless (registration .length value).render.isOk do throw (IO.userError "Valid length arithmetic rejected")
  for value in [Value.function "calc" [.binary .multiply (px 1).value (px 2).value],
      .function "calc" [.binary .add (px 1).value (.number 2)],
      .function "calc" [(px 1).value, (px 2).value],
      .function "clamp" [(px 1).value, (px 2).value],
      .binary .add (px 1).value (px 2).value,
      .function "round" [(px 1).value],
      .function "round" [.ident "other", (px 1).value, (px 2).value],
      .function "round" [(px 1).value, .number 2]] do
    rejected (registration .length value).render
  for (grammar, value) in [
      (PropertySyntax.number, Value.function "round" [.ident "pi"]),
      (.number, .function "round" [.ident "UP", .ident "PI"]),
      (.length, (Numeric.mod (px (-18)) (px 5)).value),
      (.length, (Numeric.rem (px (-18)) (px 5)).value),
      (.length, (Numeric.hypot (px 3) [px 4]).value),
      (.length, (Numeric.abs (px (-2))).value),
      (.length, .function "clamp" [.ident "none", (px 2).value, .ident "none"]),
      (.number, (Angle.sin (deg 90)).value),
      (.number, (Number.pow 2 3).value),
      (.number, (Number.sqrt 4).value),
      (.number, (Number.log 8 (some 2)).value),
      (.number, (Number.exp 1).value),
      (.number, (Numeric.sign (seconds (-1))).value),
      (.angle, (Number.asin 1).value),
      (.angle, (Numeric.atan2 (px 3) (px 4)).value)] do
    unless (registration grammar value).render.isOk do
      throw (IO.userError s!"Valid CSS math rejected: {repr value}")
  for (grammar, value) in [
      (PropertySyntax.length, Value.function "mod" [(px 2).value]),
      (.length, .function "rem" [(px 2).value, .number 1]),
      (.length, .function "hypot" [(px 2).value, (seconds 1).value]),
      (.length, .function "abs" [(px 2).value, (px 1).value]),
      (.length, .function "clamp" [(px 1).value, .ident "none", (px 2).value]),
      (.number, .function "sin" [(px 2).value]),
      (.number, .function "sin" [.number 1, .number 2]),
      (.number, .function "pow" [(px 2).value, .number 2]),
      (.number, .function "sqrt" [(px 2).value]),
      (.number, .function "log" [.number 2, .number 2, .number 2]),
      (.angle, .function "asin" [(deg 90).value]),
      (.angle, .function "atan2" [(px 2).value, .number 1]),
      (.number, .function "sign" [])] do
    rejected (registration grammar value).render
  rejected (registration .angle (.number 0)).render
  rejected (registration .time (.number 0)).render
  rejected (registration .transformFunction (.function "rotate" [(px 1).value])).render
  rejected (registration .transformFunction (.function "matrix" [.number 1])).render
  rejected (registration .transformFunction (.function "translate3d" [(px 1).value, (px 2).value, .percentage 3])).render
  for value in [Value.function "rotate" [(deg 90).value],
      .function "translate" [((px 2).scale 3).value, .percentage 10],
      .function "matrix" [.number 1, .number 0, .number 0, .number 1, .number 3, .number 4]] do
    unless (registration .transformFunction value).render.isOk do throw (IO.userError "Valid transform rejected")
  unless (registration .integer (.function "calc" [.binary .divide (.number 1) (.number 2)])).render.isOk do
    throw (IO.userError "Integer calculations must support CSS rounding")
  expect (registration (.keyword "foo") (.ident "foo")).render
    "@property --value{syntax:\"foo\";inherits:false;initial-value:foo;}"
  rejected (registration (.keyword "foo") (.ident "FOO")).render
  unless (registration .customIdent (.ident "--foo")).render.isOk do
    throw (IO.userError "Dashed custom identifiers rejected")
  unless (registration (.keyword "--foo") (.ident "--foo")).render.isOk do
    throw (IO.userError "Dashed syntax keywords rejected")
  for value in [Value.ident "red", .ident "rebeccapurple",
      (Color.relativeRgb red).value,
      (Color.relativeRgb blue ⟨.function "calc" [.binary .add (.ident "r") (.number 10)]⟩).value,
      .function "rgb" [.space [.number 255, .number 0, .number 20]],
      .function "oklch" [.space [.number 0.6, .number 0.2, .number 20]],
      .function "color-mix" [.space [.ident "in", .ident "srgb"], .ident "red", .ident "blue"],
      .function "color-mix" [.space [.ident "IN", .ident "srgb"],
        .space [.percentage 30, .ident "red"], .ident "blue"],
      .function "color-mix" [.space [.ident "in", .ident "srgb"],
        .space [.ident "red", .function "calc" [.percentage (-1)]], .ident "blue"],
      .function "color-mix" [.space [.ident "in", .ident "srgb"],
        .space [.ident "red", .function "calc" [.percentage 0]],
        .space [.ident "blue", .function "calc" [.percentage 0]]],
      .function "color" [.slash (.space [.ident "display-p3", .number 1, .number 0, .number 0]) (.number 0.5)]] do
    unless (registration .color value).render.isOk do throw (IO.userError "Valid color rejected")
  for value in [Value.ident "not-a-color", .ident "currentColor",
      (Color.relativeRgb ⟨.ident "currentColor"⟩).value,
      (Color.relativeRgb red ⟨.ident "unknown"⟩).value,
      (Color.relativeRgb red ⟨(px 2).value⟩).value,
      .function "rgb" [.dimension 1 "px", .number 0, .number 0],
      .function "oklch" [.space [.number 0.6, .number 0.2]],
      .function "color-mix" [.space [.ident "in", .ident "srgb"], .ident "red"],
      .function "color-mix" [.space [.ident "in", .ident "srgb"],
        .space [.ident "red", .percentage (-1)], .ident "blue"],
      .function "color-mix" [.space [.ident "in", .ident "srgb"],
        .space [.ident "red", .percentage 101], .ident "blue"],
      .function "color-mix" [.space [.ident "in", .ident "srgb"],
        .space [.ident "red", .percentage 0], .space [.ident "blue", .percentage 0]]] do
    rejected (registration .color value).render
  for value in [Value.function "linear-gradient" [.ident "red", .ident "blue"],
      (linearGradient (deg 90) #[⟨red, none⟩, ⟨blue, some (percent 100)⟩]).value,
      (radialGradient .center #[⟨red, none⟩, ⟨blue, none⟩]).value,
      .function "conic-gradient" [.space [.ident "from", (deg 90).value], .ident "red", .ident "blue"],
      .function "image-set" [.space [.url "image.png", .dimension 2 "x"]]] do
    unless (registration .image value).render.isOk do throw (IO.userError "Valid image rejected")
  for value in [Value.function "linear-gradient" [.dimension 2 "s"],
      .function "linear-gradient" [.ident "red"],
      .function "linear-gradient" [.ident "red", .dimension 2 "s", .ident "blue"],
      .function "linear-gradient" [.ident "red", .percentage 20, .percentage 30, .ident "blue"],
      .function "radial-gradient" [.space [.ident "at", .ident "left", .ident "right"], .ident "red", .ident "blue"],
      .function "image-set" [.space [.url "image.png", .dimension 2 "s"]]] do
    rejected (registration .image value).render
  rejected (Rule.atRuleStatement "" []).render
  let names ← match classes [item, .named "focus:ring"] with
    | .ok value => pure value
    | .error message => throw (IO.userError message)
  unless names.serializedValue == some "item focus:ring" do throw (IO.userError "Class names differ")
  match classes [.named "two tokens"] with
  | .error _ => pure ()
  | .ok _ => throw (IO.userError "Invalid class name accepted")
  let inline ← match inlineStyle [width (px 16), color red] with
    | .ok value => pure value
    | .error message => throw (IO.userError message)
  unless inline.serializedValue == some "width:16px;color:rgba(255, 0, 0, 1);" do
    throw (IO.userError "Inline declarations differ")
