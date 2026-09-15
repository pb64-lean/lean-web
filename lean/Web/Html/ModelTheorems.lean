import Html.Model
import Std.Data.TreeMap.Lemmas

namespace Web.Html

theorem firstDuplicate_none_iff (keys : List String) : firstDuplicate keys = none ↔ keys.Nodup := by
  let collect := fun (key : String) (state : Std.TreeMap String Unit × Option String) =>
    (state.1.insert key (), if state.1.contains key then some key else state.2)
  have result : ∀ keys : List String,
      (∀ key, ((keys.foldr collect ({}, none)).1.contains key = true ↔ key ∈ keys)) ∧
      ((keys.foldr collect ({}, none)).2 = none ↔ keys.Nodup) := by
    intro keys
    induction keys with
    | nil => simp [collect]
    | cons key keys ih =>
      constructor
      · intro other
        change ((keys.foldr collect ({}, none)).1.insert key ()).contains other = true ↔ other ∈ key :: keys
        rw [Std.TreeMap.contains_insert]
        simp only [Bool.or_eq_true, beq_iff_eq, Std.LawfulEqOrd.compare_eq_iff_eq, ih.1, List.mem_cons]
        simp only [eq_comm]
      · simp only [List.foldr_cons, collect, List.nodup_cons]
        split
        · rename_i present
          have member := (ih.1 key).mp present
          simp [member]
        · rename_i absent
          have missing : key ∉ keys := fun h => absent ((ih.1 key).mpr h)
          change (keys.foldr collect ({}, none)).2 = none ↔ _
          simp only [missing, not_false_eq_true, true_and]
          exact ih.2
  exact (result keys).2

theorem conditional_true (identity : String) (whenTrue whenFalse : Html Msg) :
    (Html.conditional identity true whenTrue whenFalse).interpret =
      .branch identity true whenTrue.interpret := by
  simp only [interpret, ite_true]

theorem conditional_false (identity : String) (whenTrue whenFalse : Html Msg) :
    (Html.conditional identity false whenTrue whenFalse).interpret =
      .branch identity false whenFalse.interpret := by
  simp only [interpret, Bool.false_eq_true, ↓reduceIte]

theorem source_location_irrelevant (source : SourceLocation) (html : Html Msg) :
    (Html.located source html).interpret = html.interpret := by
  simp only [interpret]

theorem foreign_is_opaque (boundary : ForeignBoundary) :
    (interpret (Msg := Msg) (.foreign boundary)).textContent = "" := by
  simp only [interpret, Tree.textContent]

theorem absent_boolean_attribute (name : AttributeName) :
    (Attribute.boolean name false).serializedValue = none := rfl

theorem present_boolean_attribute (name : AttributeName) :
    (Attribute.boolean name true).serializedValue = some "" := rfl

theorem passive_cannot_cancel (policy : EventPolicy) (passive : policy.passive = true)
    (valid : policy.valid = true) : policy.preventDefault = false := by
  cases policy with
  | mk phase isPassive prevent propagation =>
    cases isPassive <;> cases prevent <;> simp_all [EventPolicy.valid]

end Web.Html
