import Runtime.Tree

namespace Web.Runtime

theorem TreeRuntime.step_processing
    (program : TreeProgram family effects) (budget : Nat) (runtime : TreeRuntime family effects)
    (noFailure : runtime.queue.failure = none) (processing : runtime.queue.processing = true) :
    (runtime.step program budget).runtime = runtime := by
  simp [TreeRuntime.step, TreeRuntime.stepWith, DispatchQueue.beginNext, DispatchQueue.ready, noFailure, processing]

theorem TreeRuntime.step_guarded
    (program : TreeProgram family effects) (budget : Nat) (runtime : TreeRuntime family effects)
    (noFailure : runtime.queue.failure = none) (guarded : runtime.queue.dispatchDepth ≠ 0) :
    (runtime.step program budget).runtime = runtime := by
  simp [TreeRuntime.step, TreeRuntime.stepWith, DispatchQueue.beginNext, DispatchQueue.ready, noFailure, guarded]

theorem TreeRuntime.step_inactive_preserves_tree
    (program : TreeProgram family effects) (budget : Nat) (runtime : TreeRuntime family effects)
    (head : Queued (TreeInput family)) (rest : List (Queued (TreeInput family)))
    (noFailure : runtime.queue.failure = none) (unguarded : runtime.queue.dispatchDepth = 0)
    (idle : runtime.queue.processing = false) (pending : runtime.queue.pending = head :: rest)
    (inactive : runtime.owners.isLive head.value.target = false) :
    (runtime.step program budget).runtime.tree = runtime.tree ∧
      (runtime.step program budget).runtime.owners = runtime.owners ∧
      (runtime.step program budget).runtime.operations = runtime.operations := by
  simp [TreeRuntime.step, TreeRuntime.stepWith, DispatchQueue.beginNext, DispatchQueue.ready,
    noFailure, unguarded, idle, pending, Delivery.accept, inactive]

end Web.Runtime
