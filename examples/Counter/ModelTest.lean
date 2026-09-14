import Counter.Model

open Web.Examples.Counter

private def edit (model : Model) (text : String) : Model :=
  reduce model (.editStep (.observe {
    serial := model.stepField.editing.lastObservation + 1
    kind := .edit
    snapshot := { draft := .text text }
  }))

def main : IO Unit := do
  assert! (reduce {} .decrement).count = -1
  assert! (reduce (edit {} "1000") .increment).count = 1000
  assert! (reduce { count := 999999999999999999999999999999 } .increment).count =
      1000000000000000000000000000000
  assert! (edit { step := 7 } "0").step = 7
  assert! (edit { step := 7 } "1001").step = 7
  let invalid := edit {} ""
  assert! !invalid.errorMessage.isEmpty
  assert! (reduce invalid .increment).count = 0
  assert! (reduce invalid .increment).errorMessage = invalid.errorMessage
  assert! (edit invalid "7").errorMessage = ""
  assert! (edit invalid "7").step = 7
  assert! (reduce { count := -99, step := 7 } .reset).step = 7
  assert! (reduce { trace := List.replicate 20 "change" } .increment).trace.length = 20
