import Core.Effect

namespace Web

inductive Task (effects : EffectSig) (α : Type) where
  | pure (value : α)
  | request (operation : effects.Operation)
      (next : effects.Outcome operation → Task effects α)

def Task.bind (task : Task effects α) (next : α → Task effects β) : Task effects β :=
  match task with
  | .pure value => next value
  | .request op resume => .request op fun outcome => (resume outcome).bind next

instance : Monad (Task effects) where
  pure := Task.pure
  bind := Task.bind

def Task.perform (op : effects.Operation) : Task effects (effects.Outcome op) :=
  .request op .pure

def Task.translate (handle : (op : source.Operation) → Task target (source.Outcome op))
    (task : Task source α) : Task target α :=
  match task with
  | .pure value => .pure value
  | .request op next => (handle op).bind fun outcome => (next outcome).translate handle

def Task.mapEffects (mapping : EffectMap source target) (task : Task source α) : Task target α :=
  task.translate fun op => (Task.perform (mapping.operation op)).bind fun outcome =>
    pure (mapping.outcome op outcome)

def Task.left {leftEffects rightEffects : EffectSig} (task : Task leftEffects α) :
    Task (leftEffects.sum rightEffects) α :=
  task.translate fun op => Task.perform (effects := leftEffects.sum rightEffects) (Sum.inl op)

def Task.right {leftEffects rightEffects : EffectSig} (task : Task rightEffects α) :
    Task (leftEffects.sum rightEffects) α :=
  task.translate fun op => Task.perform (effects := leftEffects.sum rightEffects) (Sum.inr op)

def Task.run (fuel : Nat) (handle : effects.Handler) (task : Task effects α) : Option α :=
  match task with
  | .pure value => some value
  | .request op next =>
    match fuel with
    | 0 => none
    | remaining + 1 => (next (handle op)).run remaining handle

def Task.runState (fuel : Nat) (state : σ)
    (handle : (op : effects.Operation) → σ → effects.Outcome op × σ)
    (task : Task effects α) : Option (α × σ) :=
  match task with
  | .pure value => some (value, state)
  | .request op next =>
    match fuel with
    | 0 => none
    | remaining + 1 =>
      let (outcome, nextState) := handle op state
      (next outcome).runState remaining nextState handle

end Web
