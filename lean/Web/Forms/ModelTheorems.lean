import Forms.Model

namespace Web.Forms

theorem observe_stale (policy : Policy) (state : EditingState) (observation : Observation)
    (stale : observation.serial ≤ state.lastObservation) :
    reduce policy state (.observe observation) = state := by
  simp [reduce, EditingState.observe, stale]

theorem edit_advances (policy : Policy) (state : EditingState) (observation : Observation)
    (fresh : state.lastObservation < observation.serial) (edit : observation.kind = .edit) :
    (reduce policy state (.observe observation)).editRevision = state.editRevision + 1 ∧
      (reduce policy state (.observe observation)).pending = none := by
  simp [reduce, EditingState.observe, Nat.not_le_of_lt fresh, edit, EditingState.acceptDraft]

theorem replace_stale (policy : Policy) (state : EditingState) (replacement : Replacement)
    (stale : replacement.revision ≤ state.externalRevision) :
    reduce policy state (.replace replacement) = state := by
  simp [reduce, EditingState.replace, stale]

theorem replacement_retains_newer_edit (policy : Policy) (state : EditingState)
    (replacement : Replacement) (older : replacement.basedOn < state.editRevision) :
    (reduce policy state (.replace replacement)).snapshot = state.snapshot := by
  simp only [reduce, EditingState.replace]
  split
  · rfl
  · have different : replacement.basedOn ≠ state.editRevision := Nat.ne_of_lt older
    simp [different]

theorem deferred_order_preserves (state : EditableList Key) (keys : List Key)
    (composing : state.composing ≠ []) :
    (state.request .fallback .defer keys).renderedOrder = state.renderedOrder ∧
      (state.request .fallback .defer keys).requestedOrder = some keys := by
  cases state with
  | mk rendered requested active =>
    cases active with
    | nil => contradiction
    | cons head tail => exact ⟨rfl, rfl⟩

theorem field_receive_revalidates (validate : Draft → Except Error Value) (policy : Policy)
    (field : Field Value Error) :
    (field.receive validate policy).validation = validate field.editing.snapshot.draft := by
  rfl

theorem submit_retains_draft (validate : Draft → Except Error Value) (field : Field Value Error) :
    (field.submit validate).1.editing = field.editing := by
  rfl

theorem submit_success_validated (validate : Draft → Except Error Value) (field : Field Value Error)
    (value : Value) (accepted : (field.submit validate).2 = some value) :
    validate field.editing.snapshot.draft = .ok value := by
  simp only [Field.submit, Field.revalidate] at accepted
  cases result : validate field.editing.snapshot.draft with
  | error error => simp [result] at accepted
  | ok actual =>
    simp [result] at accepted
    cases accepted
    rfl

end Web.Forms
