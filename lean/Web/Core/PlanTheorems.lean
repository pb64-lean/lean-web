import Core.Plan

namespace Web

@[simp] theorem Directive.key_map (f : α → β) (directive : Directive effects α) :
    (directive.map f).key = directive.key := by
  cases directive <;> rfl

@[simp] theorem Plan.keys_map (f : α → β) (plan : Plan effects α) :
    (plan.map f).keys = plan.keys := by
  simp [Plan.map, Plan.keys, List.map_map, Function.comp_def]

theorem Plan.findDuplicate_none_iff (keys : List OperationKey) :
    findDuplicate keys = none ↔ keys.Nodup := by
  induction keys with
  | nil => simp [findDuplicate]
  | cons key rest ih =>
    by_cases present : key ∈ rest <;> simp [findDuplicate, present, ih, List.nodup_cons]

theorem Plan.validate_iff_valid (plan : Plan effects Msg) :
    plan.validate = .ok () ↔ plan.Valid := by
  unfold validate Valid
  cases duplicate : findDuplicate plan.keys with
  | none => simp [← findDuplicate_none_iff, duplicate]
  | some key => simp [← findDuplicate_none_iff, duplicate]

theorem Plan.valid_map (f : α → β) (plan : Plan effects α) :
    (plan.map f).Valid ↔ plan.Valid := by
  simp [Valid]

end Web
