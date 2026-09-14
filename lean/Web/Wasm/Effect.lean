import Core.Core
import LeanWasm.Application

namespace Web.Wasm

structure EffectTask (effects : EffectSig) (operation : effects.Operation) where
  call : LeanWasm.Browser.HostCall
  complete : LeanWasm.Browser.HostCompletion → Except String (effects.Outcome operation)

structure EffectSubscription (effects : EffectSig) (operation : effects.Operation) where
  selector : String
  eventType : String
  options : LeanWasm.Application.EventOptions := {}
  decode : String → Except String (effects.Outcome operation)

structure EffectInterpreter (effects : EffectSig) where
  task : (operation : effects.Operation) → Except String (EffectTask effects operation)
  subscription : (operation : effects.Operation) →
    Except String (EffectSubscription effects operation)

namespace EffectInterpreter

def empty : EffectInterpreter EffectSig.empty where
  task operation := nomatch operation
  subscription operation := nomatch operation

def sum (left : EffectInterpreter leftEffects) (right : EffectInterpreter rightEffects) :
    EffectInterpreter (EffectSig.sum leftEffects rightEffects) where
  task
    | .inl operation => do
        let task ← left.task operation
        return { call := task.call, complete := task.complete }
    | .inr operation => do
        let task ← right.task operation
        return { call := task.call, complete := task.complete }
  subscription
    | .inl operation => do
        let subscription ← left.subscription operation
        return {
          selector := subscription.selector
          eventType := subscription.eventType
          options := subscription.options
          decode := subscription.decode
        }
    | .inr operation => do
        let subscription ← right.subscription operation
        return {
          selector := subscription.selector
          eventType := subscription.eventType
          options := subscription.options
          decode := subscription.decode
        }
end EffectInterpreter

end Web.Wasm

namespace Web.Subscription

def left {leftEffects rightEffects : EffectSig}
    (subscription : Subscription leftEffects Msg) : Subscription (leftEffects.sum rightEffects) Msg := {
  operation := .inl subscription.operation
  success := subscription.success
  failure := subscription.failure
}

def right {leftEffects rightEffects : EffectSig}
    (subscription : Subscription rightEffects Msg) : Subscription (leftEffects.sum rightEffects) Msg := {
  operation := .inr subscription.operation
  success := subscription.success
  failure := subscription.failure
}

end Web.Subscription
