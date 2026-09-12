import Html.Model

namespace Web.Html

theorem firstDuplicate_none_iff (keys : List String) :
    firstDuplicate keys = none ↔ keys.Nodup := by
  induction keys with
  | nil => simp [firstDuplicate]
  | cons key keys ih =>
    simp only [firstDuplicate, List.nodup_cons]
    split
    · simp_all
    · simp_all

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
