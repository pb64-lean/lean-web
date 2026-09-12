import Policy.Queue

namespace Web.Policy.Queue

private theorem validated_bounds (state : Queue effects α)
    (accepted : state.validate = .ok ()) :
    state.active.length ≤ state.config.limit ∧
      state.pending.length ≤ state.config.pendingCapacity := by
  unfold validate at accepted
  split at accepted
  · cases accepted
  · split at accepted
    · cases accepted
    · rename_i bounds
      simp only [Bool.or_eq_true, decide_eq_true_eq] at bounds
      omega

private theorem fill_bounds (remaining : Nat) (state : Queue effects α)
    (plan : Plan effects (Event α)) :
    (Internal.fill remaining state plan).state.config = state.config ∧
      (Internal.fill remaining state plan).state.active.length ≤ state.active.length + remaining ∧
      (Internal.fill remaining state plan).state.pending.length ≤ state.pending.length := by
  induction remaining generalizing state plan with
  | zero => simp [Internal.fill]
  | succ remaining ih =>
    cases pending : state.pending with
    | nil => simp [Internal.fill, pending]
    | cons submission rest =>
      cases paused : state.paused with
      | true => simp [Internal.fill.eq_3 state plan remaining submission rest pending, paused, pending]
      | false =>
        let next := { state with
          active := state.active ++ [submission.ticket]
          pending := rest
          paused := false }
        let nextPlan := plan ++ Plan.single (.start (taskKey state.config.name submission.ticket)
          (taggedStart submission.ticket submission.start))
        have resultBounds := ih next nextPlan
        simp only [Internal.fill.eq_3 state plan remaining submission rest pending, paused, Bool.false_eq_true, ↓reduceIte]
        change (Internal.fill remaining next nextPlan).state.config = state.config ∧ _
        rcases resultBounds with ⟨config, active, waiting⟩
        refine ⟨config, ?_, ?_⟩
        · change (Internal.fill remaining next nextPlan).state.active.length ≤
            state.active.length + (remaining + 1)
          have size : next.active.length = state.active.length + 1 := by simp [next]
          omega
        · change (Internal.fill remaining next nextPlan).state.pending.length ≤ rest.length + 1
          have size : next.pending.length = rest.length := rfl
          omega

private theorem fill_capacity (state : Queue effects α) (plan : Plan effects (Event α))
    (bounds : state.active.length ≤ state.config.limit ∧
      state.pending.length ≤ state.config.pendingCapacity) :
    (Internal.fill (state.config.limit - state.active.length) state plan).state.active.length ≤
        (Internal.fill (state.config.limit - state.active.length) state plan).state.config.limit ∧
      (Internal.fill (state.config.limit - state.active.length) state plan).state.pending.length ≤
        (Internal.fill (state.config.limit - state.active.length) state plan).state.config.pendingCapacity := by
  rcases fill_bounds (state.config.limit - state.active.length) state plan with ⟨config, active, pending⟩
  rw [config]
  constructor <;> omega

private theorem finish_capacity (state : Queue effects α) (ticket : Ticket) (cancelled : Bool)
    (bounds : state.active.length ≤ state.config.limit ∧
      state.pending.length ≤ state.config.pendingCapacity) :
    (Internal.finish state ticket cancelled).state.active.length ≤
        (Internal.finish state ticket cancelled).state.config.limit ∧
      (Internal.finish state ticket cancelled).state.pending.length ≤
        (Internal.finish state ticket cancelled).state.config.pendingCapacity := by
  unfold Internal.finish
  split
  · apply fill_capacity
    have filtered := List.length_filter_le (fun current => current != ticket) state.active
    simp only
    constructor <;> omega
  · exact bounds

private theorem fill_retains_active (remaining : Nat) (state : Queue effects α)
    (plan : Plan effects (Event α)) (ticket : Ticket) (present : ticket ∈ state.active) :
    ticket ∈ (Internal.fill remaining state plan).state.active := by
  induction remaining generalizing state plan with
  | zero => simpa [Internal.fill] using present
  | succ remaining ih =>
    cases pending : state.pending with
    | nil => simpa [Internal.fill, pending] using present
    | cons submission rest =>
      cases paused : state.paused with
      | true => simpa [Internal.fill.eq_3 state plan remaining submission rest pending, paused] using present
      | false =>
        simp only [Internal.fill.eq_3 state plan remaining submission rest pending, paused, Bool.false_eq_true, ↓reduceIte]
        apply ih
        exact List.mem_append_left [submission.ticket] present

private theorem finish_retains_other (state : Queue effects α) (target other : Ticket)
    (cancelled : Bool) (present : other ∈ state.active) (different : other ≠ target) :
    other ∈ (Internal.finish state target cancelled).state.active := by
  unfold Internal.finish
  split
  · apply fill_retains_active
    simp [List.mem_filter, present, different]
  · exact present

theorem submit_capacity (state : Queue effects α) (start : TaskStart effects α)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.submit start = .ok changed) :
    changed.state.active.length ≤ changed.state.config.limit ∧
      changed.state.pending.length ≤ changed.state.config.pendingCapacity := by
  cases valid : state.validate with
  | error error => simp [submit, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    have bounds := validated_bounds state valid
    simp only [submit, valid, bind, Except.bind, pure, Except.pure] at accepted
    split at accepted
    · cases accepted
      simp_all
      omega
    · split at accepted
      · cases accepted
        simp_all
        omega
      · cases accepted

theorem submit_ticket_progression (state : Queue effects α) (start : TaskStart effects α)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.submit start = .ok changed) :
    changed.state.nextTicket = state.nextTicket + 1 := by
  cases valid : state.validate with
  | error error => simp [submit, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    simp only [submit, valid, bind, Except.bind, pure, Except.pure] at accepted
    split at accepted
    · cases accepted; rfl
    · split at accepted
      · cases accepted; rfl
      · cases accepted

theorem accept_capacity (state : Queue effects α) (event : Event α)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.accept event = .ok changed) :
    changed.state.active.length ≤ changed.state.config.limit ∧
      changed.state.pending.length ≤ changed.state.config.pendingCapacity := by
  cases valid : state.validate with
  | error error => simp [accept, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    have bounds := validated_bounds state valid
    cases event <;> simp only [accept, valid, bind, Except.bind, pure, Except.pure] at accepted <;>
      cases accepted <;> apply finish_capacity <;> exact bounds

theorem cancel_capacity (state : Queue effects α) (ticket : Ticket)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.cancel ticket = .ok changed) :
    changed.state.active.length ≤ changed.state.config.limit ∧
      changed.state.pending.length ≤ changed.state.config.pendingCapacity := by
  cases valid : state.validate with
  | error error => simp [cancel, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    have bounds := validated_bounds state valid
    simp only [cancel, valid, bind, Except.bind, pure, Except.pure] at accepted
    split at accepted
    · cases accepted
      exact finish_capacity state ticket true bounds
    · cases accepted
      have filtered := List.length_filter_le (fun submission : Submission effects α => submission.ticket != ticket) state.pending
      simp only
      constructor <;> omega

theorem resume_capacity (state : Queue effects α)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.resume = .ok changed) :
    changed.state.active.length ≤ changed.state.config.limit ∧
      changed.state.pending.length ≤ changed.state.config.pendingCapacity := by
  cases valid : state.validate with
  | error error => simp [resume, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    simp only [resume, valid, bind, Except.bind, pure, Except.pure] at accepted
    cases accepted
    exact fill_capacity { state with paused := false } .empty (validated_bounds state valid)

theorem cancel_retains_other (state : Queue effects α) (target other : Ticket)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.cancel target = .ok changed) (present : other ∈ state.active)
    (different : other ≠ target) : other ∈ changed.state.active := by
  cases valid : state.validate with
  | error error => simp [cancel, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    simp only [cancel, valid, bind, Except.bind, pure, Except.pure] at accepted
    split at accepted
    · cases accepted
      exact finish_retains_other state target other true present different
    · cases accepted
      exact present

theorem cancelAll_owned (state : Queue effects α)
    (changed : Change effects (Queue effects α) (Event α))
    (accepted : state.cancelAll = .ok changed) :
    changed.state.active = [] ∧ changed.state.pending = [] ∧
      changed.plan.directives = state.active.map (fun ticket => Directive.cancel (taskKey state.config.name ticket)) := by
  cases valid : state.validate with
  | error error => simp [cancelAll, valid, bind, Except.bind] at accepted
  | ok value =>
    cases value
    simp only [cancelAll, valid, bind, Except.bind, pure, Except.pure] at accepted
    cases accepted
    exact ⟨rfl, rfl, rfl⟩

end Web.Policy.Queue
