import Runtime.TreePrepare
import Runtime.Delivery

namespace Web.Runtime

private def acquisitions (plan : TreePlan family effects) : TreePlan family effects :=
  { plan with plan := ⟨plan.plan.directives.filter fun directive =>
      match directive with
      | .start _ _ | .setSubscription _ _ => true
      | .cancel _ | .removeSubscription _ => false⟩ }

def TreeRuntime.install (runtime : TreeRuntime family effects)
    (prepared : TreePrepared family effects) :
    TreeRuntime family effects × TreePhases family effects :=
  let (operations, cancelled) := runtime.operations.retainLive prepared.owners
  let (queue, externalOutputs) := prepared.changes.outputs.foldl
    (init := (runtime.queue, [])) fun (queue, externalOutputs) output =>
      match output with
      | .parent message => (queue.enqueue message.input, externalOutputs)
      | .external _ _ => (queue, output :: externalOutputs)
  ({ runtime with owners := prepared.owners, operations, tree := prepared.tree, queue },
    ⟨prepared.changes.cleanup, cancelled, prepared.changes.plans,
      prepared.changes.plans.map acquisitions, externalOutputs.reverse⟩)

def TreeRuntime.mount (program : TreeProgram family effects) (budget session capacity : Nat)
    (kind : family.Kind) (props : family.Props kind) :
    Except TreeError (TreeRuntime family effects × TreePhases family effects) := do
  let prepared ← prepareTreeMount program budget session kind props
  let runtime : TreeRuntime family effects :=
    ⟨prepared.owners, {}, prepared.tree, { capacity }⟩
  pure (runtime.install prepared)

def TreeRuntime.initialize (program : TreeProgram family effects) (budget session capacity : Nat)
    (kind : family.Kind) (props : family.Props kind) :
    Except TreeError (TreeRuntime family effects × TreePhases family effects) := do
  let prepared ← prepareTreeInitialize program budget session kind props
  let runtime : TreeRuntime family effects :=
    ⟨prepared.owners, {}, prepared.tree, { capacity }⟩
  pure (runtime.install prepared)

def TreeRuntime.activate (runtime : TreeRuntime family effects)
    (program : TreeProgram family effects) (budget : Nat) :
    Except TreeError (TreeRuntime family effects × TreePhases family effects) := do
  let prepared ← prepareTreeActivation program budget runtime.owners runtime.tree
  pure (runtime.install prepared)

def TreeRuntime.enqueue (runtime : TreeRuntime family effects) (input : TreeInput family) :
    TreeRuntime family effects :=
  { runtime with queue := runtime.queue.enqueue input }

inductive TreeProgress where
  | idle
  | ignored
  | committed
  | failed (error : TreeError)
  deriving Repr

structure TreeAdvance (family : TreeFamily) (effects : EffectSig) where
  runtime : TreeRuntime family effects
  phases : TreePhases family effects := {}
  progress : TreeProgress

def TreeRuntime.fail (runtime : TreeRuntime family effects) (error : TreeError) :
    TreeAdvance family effects :=
  let (owners, cleanup) := runtime.owners.dispose runtime.tree.reference
  let (operations, cancelled) := runtime.operations.retainLive owners
  ⟨{ runtime with owners, operations, queue := runtime.queue.fail (reprStr error) },
    { cleanup, cancelled }, .failed error⟩

def TreeRuntime.recover (program : TreeProgram family effects) (budget : Nat)
    (runtime : TreeRuntime family effects) (target : InstanceRef) (error : TreeError)
    (activateNew : Bool := true) : TreeAdvance family effects :=
  if !runtime.owners.isLive target then ⟨runtime, {}, .ignored⟩ else
  match prepareTreeRecovery program activateNew budget runtime.owners runtime.tree target error with
  | .error error => runtime.fail error
  | .ok prepared =>
    let (runtime, phases) := runtime.install prepared
    ⟨runtime, phases, .committed⟩

def TreeRuntime.stepWith (program : TreeProgram family effects) (activateNew : Bool) (budget : Nat)
    (runtime : TreeRuntime family effects) : TreeAdvance family effects :=
  if let some failure := runtime.queue.failure then runtime.fail (.queueFailure failure)
  else
  let (queue, next) := runtime.queue.beginNext
  let runtime := { runtime with queue }
  match next with
  | none => ⟨runtime, {}, .idle⟩
  | some queued =>
    let input := queued.value
    let delivery : Delivery Unit := ⟨input.target, (), input.completion⟩
    let (operations, accepted) := delivery.accept runtime.owners runtime.operations
    let runtime := { runtime with operations }
    if !accepted then
      ⟨{ runtime with queue := runtime.queue.finish }, {}, .ignored⟩
    else
      match (if activateNew then prepareTreeInput else prepareTreeInputInactive)
          program budget runtime.owners runtime.tree input with
      | .error error => runtime.fail error
      | .ok prepared =>
        let (runtime, phases) := runtime.install prepared
        if let some failure := runtime.queue.failure then
          let failed := runtime.fail (.queueFailure failure)
          { failed with phases := {
              cleanup := phases.cleanup ++ failed.phases.cleanup
              cancelled := phases.cancelled ++ failed.phases.cancelled } }
        else
          ⟨{ runtime with queue := runtime.queue.finish }, phases, .committed⟩

def TreeRuntime.step (program : TreeProgram family effects) (budget : Nat)
    (runtime : TreeRuntime family effects) : TreeAdvance family effects :=
  runtime.stepWith program true budget

def TreeRuntime.stepInactive (program : TreeProgram family effects) (budget : Nat)
    (runtime : TreeRuntime family effects) : TreeAdvance family effects :=
  runtime.stepWith program false budget

end Web.Runtime
