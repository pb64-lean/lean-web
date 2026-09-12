import IR.Visual.Model

namespace Web.IR.Visual

theorem stop_valid : stopButton.Valid := by
  unfold FixedButton.Valid
  decide

theorem stop_visible (v : Viewport) (hw : 80 ≤ v.width) (hh : 80 ≤ v.height)
    (below : Observation Bool) : StopVisible v (render v (stopButton.display v) below) := by
  have hbox : ∀ p, (stopButton.box v).Contains p → v.bounds.Contains p := by
    intro p hp
    dsimp [Rect.Contains, FixedButton.box, stopButton, Viewport.bounds] at hp ⊢
    rcases hp with ⟨hx0, hx1, hy0, hy1⟩
    exact ⟨by omega, by omega, by omega, by omega⟩
  have hicon : ∀ p, (stopButton.iconBox v).Contains p → (stopButton.box v).Contains p := by
    intro p hp
    dsimp [Rect.Contains, FixedButton.iconBox, FixedButton.box, stopButton] at hp ⊢
    rcases hp with ⟨hx0, hx1, hy0, hy1⟩
    exact ⟨by omega, by omega, by omega, by omega⟩
  refine ⟨?_, hbox, ?_, ?_, ?_, ?_⟩
  · dsimp [FixedButton.box, stopButton]
    exact ⟨by omega, by omega, by omega, by omega⟩
  · refine ⟨⟨v.width - 48, 32⟩, ?_⟩
    dsimp [Rect.Contains, FixedButton.iconBox, FixedButton.box, stopButton]
    exact ⟨by omega, by omega, by omega, by omega⟩
  · intro p hp
    have hb := hicon p hp
    have hv := hbox p hb
    simp [render, FixedButton.display, paintAt, hp, hb, hv]
    rfl
  · intro p hb hn
    have hv := hbox p hb
    simp [render, FixedButton.display, paintAt, hb, hn, hv]
    rfl
  · intro p hb
    have hv := hbox p hb
    simp [render, FixedButton.display, hitAt, hb, hv]
    rfl

theorem stop_visible_in_browser (browser : BrowserModel Bool) (v : Viewport)
    (hw : 80 ≤ v.width) (hh : 80 ≤ v.height) (models : ModelsFixedButtons browser v)
    (below actual : Observation Bool)
    (frame : browser v stopButton.toView.interpret below actual) : StopVisible v actual := by
  rw [models stopButton stop_valid below actual frame]
  exact stop_visible v hw hh below

theorem stop_handler :
    ∃ event : Html.EventBinding Bool, event.eventType = .click ∧
      (∀ payload, event.handle payload = some false) ∧
      ∃ name attrs props children,
        stopButton.toView.interpret = .element name attrs props [event] children := by
  refine ⟨{ eventType := .click, handle := fun _ => some false }, rfl, fun _ => rfl, ?_⟩
  simp only [FixedButton.toView, IR.View.interpret, stopButton]
  exact ⟨_, _, _, _, rfl⟩

end Web.IR.Visual
