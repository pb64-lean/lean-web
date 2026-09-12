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
