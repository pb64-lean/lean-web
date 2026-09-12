import Core.Task

namespace Web.Policy

inductive RetryMode where
  | readOnly
  | idempotent (key : String)
  deriving BEq, DecidableEq, Repr

structure RetryConfig (Error : Type) where
  maxAttempts : Nat
  retryable : Error → Bool
  milliseconds : Nat → Error → Nat

inductive RetryError (Error : Type) where
  | invalidAttempts
  | invalidIdempotencyKey
  | rejected (attempts : Nat) (error : Error)
  | exhausted (attempts : Nat) (error : Error)
  deriving BEq, DecidableEq, Repr

private def retryLoop (config : RetryConfig Error) (mode : RetryMode)
    (delay : Nat → Task effects Unit)
    (attempt : Nat → RetryMode → Task effects (Except Error α)) :
    Nat → Nat → Task effects (Except (RetryError Error) α)
  | 0, _ => .pure (.error .invalidAttempts)
  | remaining + 1, index => do
    match ← attempt index mode with
    | .ok value => return .ok value
    | .error error =>
      if !config.retryable error then return .error (.rejected index error)
      else if remaining = 0 then return .error (.exhausted index error)
      else
        delay (config.milliseconds index error)
        retryLoop config mode delay attempt remaining (index + 1)

def retry (config : RetryConfig Error) (mode : RetryMode)
    (delay : Nat → Task effects Unit)
    (attempt : Nat → RetryMode → Task effects (Except Error α)) :
    Task effects (Except (RetryError Error) α) :=
  match mode with
  | .idempotent "" => .pure (.error .invalidIdempotencyKey)
  | _ => retryLoop config mode delay attempt config.maxAttempts 1

end Web.Policy
