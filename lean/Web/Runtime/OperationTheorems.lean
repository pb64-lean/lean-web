import Runtime.Operation

namespace Web.Runtime

theorem Operations.cancel_rejects (state : Operations) (token : OperationToken) :
    (state.cancel token.operation).1.accepts token = false := by
  simp [Operations.cancel, Operations.accepts, List.any_eq_false]
  intro candidate _ different equal
  subst candidate
  exact different rfl

theorem Operations.complete_rejects_repeat (state : Operations) (token : OperationToken) :
    (state.complete token).1.accepts token = false := by
  unfold Operations.complete
  split
  · exact Operations.cancel_rejects state token
  · simpa using ‹¬state.accepts token = true›

theorem Operations.inactive_rejects (state : Operations) (owners : Ownership)
    (token : OperationToken) (inactive : owners.isLive token.operation.owner = false) :
    state.acceptsLive owners token = false := by
  simp [Operations.acceptsLive, inactive]

end Web.Runtime
