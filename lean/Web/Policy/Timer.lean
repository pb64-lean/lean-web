import Core.Task

namespace Web.Policy.Timer

inductive Operation where
  | sleep (milliseconds : Nat)
  deriving BEq, DecidableEq, Repr

def effects : EffectSig where
  Operation := Operation
  Result := fun _ => Unit
  Error := fun _ => Empty

def sleep (milliseconds : Nat) : Task effects Unit :=
  .request (.sleep milliseconds) fun outcome =>
    match outcome with
    | .ok value => .pure value
    | .error impossible => nomatch impossible

end Web.Policy.Timer
