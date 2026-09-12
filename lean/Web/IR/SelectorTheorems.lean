import IR.Selector
import IR.PatchTheorems

namespace Web.IR

theorem selected_refresh_preserves (description : SelectedView State Msg Selected)
    (before : SelectedCache description) (state : State) (budget : Nat) :
    (description.refresh before state budget).next.view.interpret =
      (description.render (description.select state)).interpret := by
  unfold SelectedView.refresh
  split
  · rename_i same
    have equal := description.equal_sound _ _ same
    simpa only [equal] using before.represents
  · rfl

theorem selected_patch_preserves (description : SelectedView State Msg Selected)
    (before : SelectedCache description) (state : State) (budget : Nat) :
    (description.refresh before state budget).patch.apply =
      (description.render (description.select state)).interpret := by
  rw [Patch.apply_eq]
  exact selected_refresh_preserves description before state budget

theorem selected_equal_reuses (description : SelectedView State Msg Selected)
    (before : SelectedCache description) (state : State) (budget : Nat)
    (same : description.equal before.selected (description.select state) = true) :
    (description.refresh before state budget).next = before ∧
      (description.refresh before state budget).reused = true := by
  simp [SelectedView.refresh, same]

end Web.IR
