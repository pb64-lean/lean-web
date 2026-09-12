import IR.Patch

namespace Web.IR

theorem Change.apply_eq {before after : α} (change : Change α before after) : change.apply = after := by
  cases change <;> rfl

mutual
  theorem Patch.apply_eq {before after : Html.Tree Msg} (patch : Patch Msg before after) :
      patch.apply = after := by
    cases patch with
    | keep => rfl
    | replace value => rfl
    | text value => rfl
    | element attributes properties events children =>
      simp only [Patch.apply, Change.apply_eq, ChildrenPatch.apply_eq]
    | fragment children => simp only [Patch.apply, ChildrenPatch.apply_eq]
    | branch child => simp only [Patch.apply, Patch.apply_eq]
    | keyed children => simp only [Patch.apply, KeyedPatch.apply_eq]
    | component child => simp only [Patch.apply, Patch.apply_eq]
    | control binding child => simp only [Patch.apply, Patch.apply_eq]
    | form binding child => simp only [Patch.apply, Patch.apply_eq]

  theorem ChildrenPatch.apply_eq {before after : List (Html.Tree Msg)}
      (patch : ChildrenPatch Msg before after) : patch.apply = after := by
    cases patch with
    | nil => rfl
    | cons head tail => simp only [ChildrenPatch.apply, Patch.apply_eq, ChildrenPatch.apply_eq]

  theorem KeyedPatch.apply_eq {before after : List (String × Html.Tree Msg)}
      (patch : KeyedPatch Msg before after) : patch.apply = after := by
    cases patch with
    | nil => rfl
    | aligned head tail => simp only [KeyedPatch.apply, Patch.apply_eq, KeyedPatch.apply_eq]
    | cons key head tail => simp only [KeyedPatch.apply, Patch.apply_eq, KeyedPatch.apply_eq]
end

theorem apply_diff (before after : View Msg) (budget : Nat) :
    (diff before after budget).apply = after.interpret :=
  Patch.apply_eq _

end Web.IR
