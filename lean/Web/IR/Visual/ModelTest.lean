import IR.Visual.ModelTheorems

namespace Web.IR.Visual.Test

def below : Observation Bool := ⟨fun _ => some .red, fun _ => some true⟩

def saveButton : FixedButton String :=
  ⟨8, 12, 64, 40, ⟨20, 40, 60⟩, ⟨4, 6, 56, 28⟩, ⟨220, 240, 255⟩, "Save", "save"⟩

example (v : Viewport) (width : 80 ≤ v.width) (height : 60 ≤ v.height)
    (below : Observation String) : saveButton.Rendered v
      (render v (saveButton.display v) below) 8 := by
  apply saveButton.rendered v 8
  · unfold FixedButton.Valid saveButton
    decide
  · dsimp [FixedButton.Fits, saveButton]
    exact ⟨by omega, by omega, by omega, by omega, by omega⟩

example (upper : Rect) (gap height : Int) (spacing : 0 ≤ gap)
    (display : DisplayList String) (base : Observation String) (v : Viewport) (p : Pixel)
    (visible : v.bounds.Contains p) (inside : upper.Contains p) :
    (render v (display.clipped (upper.below gap height)) base).pixel p = base.pixel p ∧
    (render v (display.clipped (upper.below gap height)) base).target p = base.target p := by
  exact render_preserved_by_disjoint v _ upper _ (display.clipped_within _)
    (upper.disjoint_below gap height spacing) base p visible inside

example (actual : Observation Bool) : ¬ StopVisible ⟨79, 80⟩ actual := by
  intro h
  have hm := h.margins.1
  dsimp [FixedButton.box, stopButton] at hm
  omega

def main : IO Unit := do
  let upper : Rect := ⟨4, 8, 24, 16⟩
  let lower := upper.below 6 20
  let oversized : DisplayList String := {
    fills := [⟨⟨0, 0, 100, 100⟩, ⟨0, 0, 100, 100⟩, ⟨1, 2, 3⟩⟩]
    hits := [⟨⟨0, 0, 100, 100⟩, ⟨0, 0, 100, 100⟩, "lower"⟩] }
  let initial : Observation String := ⟨fun _ => some .white, fun _ => some "upper"⟩
  let bounded := render ⟨100, 100⟩ (oversized.clipped lower) initial
  unless bounded.pixel ⟨4, 23⟩ = some .white ∧ bounded.target ⟨4, 23⟩ = some "upper" ∧
      bounded.pixel ⟨4, 30⟩ = some ⟨1, 2, 3⟩ ∧ bounded.target ⟨4, 30⟩ = some "lower" ∧
      bounded.pixel ⟨28, 30⟩ = some .white ∧ bounded.pixel ⟨4, 50⟩ = some .white do
    throw (IO.userError "Clipped sibling painting or hit testing escaped its layout region")
  unless (upper.intersect lower).width = 24 ∧ (upper.intersect lower).height = 0 do
    throw (IO.userError "Disjoint rectangles produced a nonempty intersection")
  let .ok css := stopButton.stylesheet.render | throw (IO.userError "Stylesheet lowering failed")
  unless css.contains "right:16px;top:16px;width:48px;height:48px;" &&
      css.contains "left:16px;top:16px;width:16px;height:16px;" do
    throw (IO.userError "Stylesheet geometry differs from the semantic layout")
  unless css.contains ":focus-visible{outline:2px solid" && css.contains "outline-offset:2px;box-shadow:" do
    throw (IO.userError "Keyboard focus has no visible decoration")
  let changed := { stopButton with iconColor := Color.red }
  unless changed.className != stopButton.className do
    throw (IO.userError "Distinct paint values share a stylesheet selector")
  let .element _ attributes _ _ _ := stopButton.toView | throw (IO.userError "Missing button")
  unless attributes.contains (.text ⟨none, "class"⟩ (some stopButton.className.name)) &&
      !attributes.any (fun attr => match attr with
        | .text name _ | .boolean name _ => name.localName == "style") do
    throw (IO.userError "The view does not use its stylesheet")
  for (w, h) in [(80, 80), (81, 83), (320, 568), (8192, 80), (80, 8192)] do
    let v : Viewport := ⟨w, h⟩
    let o := render v (stopButton.display v) below
    for x in List.range 48 do
      for y in List.range 48 do
        let p : Pixel := ⟨w - 64 + x, 16 + y⟩
        let expected := if 16 ≤ x ∧ x < 32 ∧ 16 ≤ y ∧ y < 32 then Color.white else .black
        unless o.pixel p = some expected ∧ o.target p = some false do
          throw (IO.userError "incorrect visual observation")
    unless o.pixel ⟨0, 0⟩ = some .red ∧ o.target ⟨0, 0⟩ = some true ∧
        o.pixel ⟨-1, 0⟩ = none do
      throw (IO.userError "incorrect outside observation")
  let v : Viewport := ⟨80, 80⟩
  let redIcon := { stopButton with iconColor := Color.red }
  unless (render v (redIcon.display v) below).pixel ⟨32, 32⟩ = some .red do
    throw (IO.userError "changed icon was ignored")
  let resume := { stopButton with action := true }
  unless (render v (resume.display v) below).target ⟨32, 32⟩ = some true do
    throw (IO.userError "changed action was ignored")
  let covered := { stopButton.display v with
    fills := (stopButton.display v).fills ++ [⟨v.bounds, v.bounds, .red⟩] }
  unless (render v covered below).pixel ⟨32, 32⟩ = some .red do
    throw (IO.userError "later fill was ignored")

end Web.IR.Visual.Test

def main : IO Unit := Web.IR.Visual.Test.main
