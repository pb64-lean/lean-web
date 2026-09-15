import Css.Values

open Web.Css

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def rendered (value : Value) (expected : String) : IO Unit := do
  let actual ← match value.render with
    | .ok result => pure result
    | .error error => throw (IO.userError error)
  ensure (actual == expected) s!"CSS value mismatch: {actual} != {expected}"

def main : IO Unit := do
  for (value, expected) in [
      ((0 : Decimal), "0"), (12, "12"), (-12, "-12"), (0.125, "0.125"),
      (-0.125, "-0.125"), (⟨1, 8⟩, "0.00000001"), (⟨1200, 2⟩, "12.00")] do
    ensure (value.render == expected) "Decimal serialization changed its exact value"
  ensure ((0.125 : Decimal).compare ⟨125, 3⟩ == .eq) "Decimal comparison depends on scale"
  ensure ((-1 : Decimal).compare 0 == .lt) "Signed decimal comparison failed"
  ensure ((1.01 : Decimal).isBetween 0 1 == false) "Decimal range check failed"
  for (name, expected) in [
      ("a-b_1", "a-b_1"), ("1a", "\\31 a"), ("-1a", "-\\31 a"), ("-", "\\-"),
      ("a.b", "a\\.b"), ("a b", "a\\ b"), ("雪", "雪"), ("a\nF", "a\\a F")] do
    ensure ((identifier name).toOption == some expected) "Identifier escaping changed a token"
  ensure (!(identifier "").isOk && !(identifier "a\x00b").isOk) "Invalid identifier accepted"
  rendered (.string "a\"b\\c\nF") "\"a\\\"b\\\\c\\a F\""
  rendered (.url "images/a\"b.png") "url(\"images/a\\\"b.png\")"
  rendered (.space [.ident "a", .ident "b"]) "a b"
  rendered (.comma [.ident "a", .ident "b"]) "a, b"
  rendered (.brackets [.ident "content-start", .ident "sidebar-end"]) "[content-start sidebar-end]"
  rendered (.brackets []) "[]"
  rendered (.brackets [.ident "a]b", .string "c]d", .brackets [.number 2]]) "[a\\]b \"c]d\" [2]]"
  rendered (.ident "[content-start]") "\\[content-start\\]"
  rendered (-(px 2)).value "-2px"
  rendered (-(percent 5)).value "-5%"
  rendered ((-1 : Number).value) "-1"
  rendered ((px 12 + px 3).value) "calc((12px + 3px))"
  rendered ((px 12).scale 2).value "calc((12px * 2))"
  rendered ((percent 100 - (px 32).toPercentage).value) "calc((100% - 32px))"
  rendered ((Numeric.clamp (px 10) (px 20) (px 30)).value) "clamp(10px, 20px, 30px)"
  rendered (Numeric.round (px 23) (px 10)).value "round(nearest, 23px, 10px)"
  rendered (Numeric.round (px 23) (px 10) .down).value "round(down, 23px, 10px)"
  rendered (Number.round Number.pi).value "round(nearest, calc(pi))"
  rendered ((px (-18)).mod (px 5)).value "mod(-18px, 5px)"
  rendered ((px (-18)).rem (px 5)).value "rem(-18px, 5px)"
  rendered ((px 3).hypot [px 4]).value "hypot(3px, 4px)"
  rendered ((deg 90).sin).value "sin(90deg)"
  rendered (Number.pow 2 3).value "pow(2, 3)"
  rendered (Color.relativeRgb red).value "rgb(from rgba(255, 0, 0, 1) r g b)"
  rendered (rgba 20 38 30 0.5).value "rgba(20, 38, 30, 0.5)"
  rendered (hexColor "14261e55").value "#14261e55"
  rendered (hexColor "f0f").value "#f0f"
  for bad in [Value.dimension 1 "px;", .space [], .comma [], .string "\x00",
      .rgba 256 0 0 1, .rgba 0 0 0 (-0.1), .rgba 0 0 0 1.1,
      .hexColor "#ffffff", .hexColor "fffff", .hexColor "zzzzzz",
      .customProperty (.named "accent") none, .brackets [.ident ""],
      .brackets [.dimension 1 "px;"]] do
    ensure (!bad.validate.isOk) "Invalid CSS value accepted"
  let accent : Variable Color := .named "--accent"
  rendered (accent.reference (some red)).value "var(--accent, rgba(255, 0, 0, 1))"
  let image : Value := .asset (.named "hero")
  ensure (!image.render.isOk) "An undeclared asset was emitted"
  ensure ((image.render (fun name => pure ("/assets/" ++ name.name ++ ".png"))).toOption ==
    some "url(\"/assets/hero.png\")") "Asset resolution failed"
  let nested := Value.function "image-set" [.space [image, .dimension 1 "x"],
    .customProperty (.named "--fallback") (some (.asset (.named "fallback")))]
  ensure (nested.assets.map AssetId.name == ["hero", "fallback"]) "Nested assets were omitted"
  let bracketed := Value.brackets [image, .brackets [.asset (.named "fallback")]]
  ensure (bracketed.assets.map AssetId.name == ["hero", "fallback"]) "Bracketed assets were omitted"
  ensure ((bracketed.render (fun name => pure ("/" ++ name.name))).toOption ==
    some "[url(\"/hero\") [url(\"/fallback\")]]") "Bracketed asset resolution failed"
