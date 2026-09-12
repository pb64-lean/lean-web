import IR.Visual.ModelTheorems

namespace Web.IR.Visual.Test

def below : Observation Bool := ⟨fun _ => some .red, fun _ => some true⟩

example (actual : Observation Bool) : ¬ StopVisible ⟨79, 80⟩ actual := by
  intro h
  have hm := h.margins.1
  dsimp [FixedButton.box, stopButton] at hm
  omega

def main : IO Unit := do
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
