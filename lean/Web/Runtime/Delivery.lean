import Runtime.Operation

namespace Web.Runtime

structure Delivery (α : Type) where
  target : InstanceRef
  message : α
  completion : Option OperationToken := none
  deriving Repr, BEq, DecidableEq

def Delivery.accept (delivery : Delivery α) (owners : Ownership)
    (operations : Operations) : Operations × Bool :=
  if !owners.isLive delivery.target then (operations, false)
  else
    match delivery.completion with
    | none => (operations, true)
    | some token =>
      if token.operation.owner == delivery.target then operations.complete token
      else (operations, false)

end Web.Runtime
