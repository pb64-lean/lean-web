import Syntax.Css

open Web.Css
open scoped Web.Syntax

private def item : Selector := (ClassName.named "item").selector

private def responsive (breakpoint : Decimal) : Stylesheet := css! {
  media (.maxWidth (px breakpoint)) {
    rule (item) { display := .none }
  }
}

private def authored : Stylesheet := css! {
  rule (item) {
    display := .block;
    display := .flex;
    width := px 120;
    color := rgb 20 30 40;
    declaration (important (cssWide backgroundColor .inherit))
  };
  selectors ([item, .type "button"]) { padding := px 8 };
  include (responsive 760);
  supports (.declaration (display .grid)) {
    layer ("layout") {
      rule (item) { display := .grid }
    }
  }
}

private def ordinary : Stylesheet := [
  rule item [display .block, display .flex, width (px 120), color (rgb 20 30 40),
    important (cssWide backgroundColor .inherit)],
  .style [item, .type "button"] [padding (px 8)],
  .media (.maxWidth (px 760)) [rule item [display .none]],
  .supports (.declaration (display .grid)) [
    .layer "layout" [rule item [display .grid]]]
]

example : authored = ordinary := rfl
example : (css! {} : Stylesheet) = [] := rfl
example : (css! { rule (item) { width := px 1; }; }) = [rule item [width (px 1)]] := rfl

/-- error: Application type mismatch: The argument
  rgb 1 2 3
has type
  Color
but is expected to have type
  Size
in the application
  width.set (rgb 1 2 3) -/
#guard_msgs (error, drop info) in
#check (css! { rule (item) { width := rgb 1 2 3 } })

def main : IO Unit := do
  let actual ← match Stylesheet.render authored with
    | .ok result => pure result
    | .error error => throw (IO.userError error)
  unless actual.contains "display:block;display:flex;" do
    throw (IO.userError "CSS notation changed declaration order")
  unless actual.contains "@media" && actual.contains "@supports" && actual.contains "@layer" do
    throw (IO.userError "CSS notation omitted nested rules")
