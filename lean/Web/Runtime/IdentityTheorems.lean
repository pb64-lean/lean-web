import Runtime.Identity

namespace Web.Runtime

@[simp] theorem pathContains_self (path : List ChildKey) :
    pathContains path path = true := by
  induction path with
  | nil => rfl
  | cons head tail ih => simp [pathContains, ih]

theorem Ownership.disposed_inactive (state : Ownership) (owner : InstanceRef) :
    (state.dispose owner).1.isLive owner = false := by
  unfold Ownership.dispose
  split
  · simp [Ownership.isLive, List.any_eq_false]
    intro scope _ notWithin equal
    subst owner
    simp at notWithin
  · simpa using ‹¬state.isLive owner = true›

theorem Ownership.dispose_idempotent (state : Ownership) (owner : InstanceRef) :
    (state.dispose owner).1.dispose owner = ((state.dispose owner).1, []) := by
  rw [Ownership.dispose]
  rw [Ownership.disposed_inactive]
  rfl

end Web.Runtime
