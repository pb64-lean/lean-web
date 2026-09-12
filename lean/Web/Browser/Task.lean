import Core.Plan

namespace Web.Browser

structure Request (effects : EffectSig) (Msg : Type) where
  operation : effects.Operation
  resume : effects.Outcome operation → Task effects Msg

def taskKind : Task effects Msg → String
  | .pure _ => "pure"
  | .request .. => "request"

def taskValues : Task effects Msg → Array Msg
  | .pure value => #[value]
  | .request .. => #[]

def taskRequests : Task effects Msg → Array (Request effects Msg)
  | .pure _ => #[]
  | .request operation resume => #[⟨operation, resume⟩]

def requestOperation (request : Request effects Msg) : effects.Operation := request.operation

def requestSuccess (request : Request effects Msg) (result : effects.Result request.operation) :
    Task effects Msg := request.resume (.ok result)

def requestError (request : Request effects Msg) (error : effects.Error request.operation) :
    Task effects Msg := request.resume (.error error)

def planDirectives (plan : Plan effects Msg) : Array (Directive effects Msg) :=
  plan.directives.toArray

def planErrors (plan : Plan effects Msg) : Array String :=
  match plan.validate with
  | .ok _ => #[]
  | .error (.duplicateOperation key) => #[key.value]

def directiveKind : Directive effects Msg → String
  | .start .. => "start"
  | .cancel _ => "cancel"
  | .setSubscription .. => "subscribe"
  | .removeSubscription _ => "unsubscribe"

def directiveKey (directive : Directive effects Msg) : String := directive.key.value

def directiveStarts : Directive effects Msg → Array (TaskStart effects Msg)
  | .start _ task => #[task]
  | _ => #[]

def directiveSubscriptions : Directive effects Msg → Array (Subscription effects Msg)
  | .setSubscription _ subscription => #[subscription]
  | _ => #[]

def startTask (start : TaskStart effects Msg) : Task effects Msg := start.task

def startCancelled (start : TaskStart effects Msg) : Array Msg := start.cancelled.toArray

def subscriptionOperation (subscription : Subscription effects Msg) : effects.Operation :=
  subscription.operation

def subscriptionSuccess (subscription : Subscription effects Msg)
    (result : effects.Result subscription.operation) : Msg := subscription.success result

def subscriptionError (subscription : Subscription effects Msg)
    (error : effects.Error subscription.operation) : Msg := subscription.failure error

def subscriptionSame [DecidableEq effects.Operation]
    (left right : Subscription effects Msg) : Bool := left.sameConfiguration right

end Web.Browser
