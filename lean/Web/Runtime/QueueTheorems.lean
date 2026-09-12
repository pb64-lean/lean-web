import Runtime.Queue

namespace Web.Runtime

theorem DispatchQueue.guarded_no_begin (queue : DispatchQueue α) :
    (queue.enterDispatch.beginNext).2 = none := by
  simp [DispatchQueue.enterDispatch, DispatchQueue.beginNext, DispatchQueue.ready]

theorem DispatchQueue.processing_no_begin (queue : DispatchQueue α)
    (busy : queue.processing = true) : queue.beginNext.2 = none := by
  simp [DispatchQueue.beginNext, DispatchQueue.ready, busy]

theorem DispatchQueue.enqueue_order (queue : DispatchQueue α) (value : α)
    (live : queue.failure = none) (room : queue.pending.length < queue.capacity) :
    (queue.enqueue value).pending = queue.pending ++ [⟨queue.nextSequence, value⟩] := by
  simp [DispatchQueue.enqueue, live, room]

end Web.Runtime
