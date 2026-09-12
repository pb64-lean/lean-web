import IR.Model

namespace Web.IR

theorem lower_preserves (html : Html Msg) : (lower html).interpret = html.interpret := by
  fun_induction lower html with
  | case1 value => simp only [View.interpret, Html.interpret]
  | case2 name attributes properties events children ih =>
    simp only [View.interpret, Html.interpret, List.map_map]
    congr 1
    exact List.map_congr_left ih
  | case3 children ih =>
    simp only [View.interpret, Html.interpret, List.map_map]
    congr 1
    exact List.map_congr_left ih
  | case4 identity condition whenTrue whenFalse ihTrue ihFalse =>
    cases condition <;> simp [View.interpret, Html.interpret, ihTrue, ihFalse]
  | case5 identity children ih =>
    simp only [View.interpret, Html.interpret, List.map_map, Function.comp_def]
    congr 1
    apply List.map_congr_left
    intro child member
    exact Prod.ext rfl (ih child member)
  | case6 boundary content ih =>
    simp only [View.interpret, Html.interpret, ih]
  | case7 boundary => simp only [View.interpret, Html.interpret]
  | case8 source content ih =>
    simpa only [View.interpret, Html.interpret] using ih
  | case9 binding content ih => simp only [View.interpret, Html.interpret, ih]
  | case10 binding content ih => simp only [View.interpret, Html.interpret, ih]
  | case11 boundary => simp only [View.interpret]

def compile (view : State → Html Msg) : CompiledView State Msg view where
  evaluate := fun state => lower (view state)
  preserves := fun state => lower_preserves (view state)

theorem compile_fallback_agree (view : State → Html Msg) (state : State) :
    ((compile view).evaluate state).interpret =
      ((fallback view).evaluate state).interpret := by
  simpa only [compile, fallback, View.interpret] using lower_preserves (view state)

theorem compiled_text_preserves (compiled : CompiledView State Msg view) (state : State) :
    ((compiled.evaluate state).interpret).textContent = (view state).interpret.textContent := by
  rw [compiled.preserves]

theorem source_location_irrelevant (source : Html.SourceLocation) (view : View Msg) :
    (View.located source view).interpret = view.interpret := by
  simp only [View.interpret]

end Web.IR
