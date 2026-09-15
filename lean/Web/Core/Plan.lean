import Core.Task

namespace Web

structure OperationKey where
  value : String
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr, Inhabited

inductive ResourceLifetime where
  | task
  | component
  deriving BEq, DecidableEq, Repr

structure TaskStart (effects : EffectSig) (Msg : Type) where
  task : Task effects Msg
  cancelled : Option Msg := none
  resources : ResourceLifetime := .task

def TaskStart.ofTask (task : Task effects (Except Error Result))
    (success : Result → Msg) (failure : Error → Msg) (cancelled : Option Msg := none)
    (resources : ResourceLifetime := .task) :
    TaskStart effects Msg where
  task := task.bind fun outcome => .pure <| match outcome with
    | .ok result => success result
    | .error error => failure error
  cancelled := cancelled
  resources := resources

def TaskStart.map (f : α → β) (start : TaskStart effects α) : TaskStart effects β where
  task := start.task.bind fun message => .pure (f message)
  cancelled := start.cancelled.map f
  resources := start.resources

structure Subscription (effects : EffectSig) (Msg : Type) where
  operation : effects.Operation
  success : effects.Result operation → Msg
  failure : effects.Error operation → Msg

def Subscription.map (f : α → β) (subscription : Subscription effects α) :
    Subscription effects β where
  operation := subscription.operation
  success := f ∘ subscription.success
  failure := f ∘ subscription.failure

def Subscription.sameConfiguration [DecidableEq effects.Operation]
    (left : Subscription effects α) (right : Subscription effects β) : Bool :=
  decide (left.operation = right.operation)

inductive Directive (effects : EffectSig) (Msg : Type) where
  | start (key : OperationKey) (task : TaskStart effects Msg)
  | cancel (key : OperationKey)
  | setSubscription (key : OperationKey) (subscription : Subscription effects Msg)
  | removeSubscription (key : OperationKey)

def Directive.key : Directive effects Msg → OperationKey
  | .start key _ | .cancel key | .setSubscription key _ | .removeSubscription key => key

def Directive.map (f : α → β) : Directive effects α → Directive effects β
  | .start key task => .start key (task.map f)
  | .cancel key => .cancel key
  | .setSubscription key subscription => .setSubscription key (subscription.map f)
  | .removeSubscription key => .removeSubscription key

def TaskStart.mapEffects (mapping : EffectMap source target) (start : TaskStart source Msg) :
    TaskStart target Msg where
  task := start.task.mapEffects mapping
  cancelled := start.cancelled
  resources := start.resources

def Subscription.mapEffects (mapping : EffectMap source target) (value : Subscription source Msg) :
    Subscription target Msg where
  operation := mapping.operation value.operation
  success := value.success ∘ mapping.result value.operation
  failure := value.failure ∘ mapping.error value.operation

def Subscription.left (value : Subscription leftEffects Msg) :
    Subscription (EffectSig.sum leftEffects rightEffects) Msg := value.mapEffects .left

def Subscription.right (value : Subscription rightEffects Msg) :
    Subscription (EffectSig.sum leftEffects rightEffects) Msg := value.mapEffects .right

def Directive.mapEffects (mapping : EffectMap source target) : Directive source Msg → Directive target Msg
  | .start key task => .start key (task.mapEffects mapping)
  | .cancel key => .cancel key
  | .setSubscription key value => .setSubscription key (value.mapEffects mapping)
  | .removeSubscription key => .removeSubscription key

structure Plan (effects : EffectSig) (Msg : Type) where
  directives : List (Directive effects Msg) := []

def Plan.empty : Plan effects Msg := ⟨[]⟩

def Plan.single (directive : Directive effects Msg) : Plan effects Msg := ⟨[directive]⟩

def Plan.append (left right : Plan effects Msg) : Plan effects Msg :=
  ⟨left.directives ++ right.directives⟩

instance : Append (Plan effects Msg) := ⟨Plan.append⟩

def Plan.map (f : α → β) (plan : Plan effects α) : Plan effects β :=
  ⟨plan.directives.map (Directive.map f)⟩

def Plan.mapEffects (mapping : EffectMap source target) (plan : Plan source Msg) : Plan target Msg :=
  ⟨plan.directives.map (Directive.mapEffects mapping)⟩

def Plan.keys (plan : Plan effects Msg) : List OperationKey :=
  plan.directives.map Directive.key

def Plan.Valid (plan : Plan effects Msg) : Prop := plan.keys.Nodup

inductive PlanError where
  | duplicateOperation (key : OperationKey)
  deriving BEq, DecidableEq, Repr

def Plan.findDuplicate : List OperationKey → Option OperationKey
  | [] => none
  | key :: rest => if key ∈ rest then some key else findDuplicate rest

def Plan.validate (plan : Plan effects Msg) : Except PlanError Unit :=
  match findDuplicate plan.keys with
  | none => .ok ()
  | some key => .error (.duplicateOperation key)

end Web
