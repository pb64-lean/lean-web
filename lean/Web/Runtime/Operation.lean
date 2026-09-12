import Runtime.Identity
import Core.Plan

namespace Web.Runtime

structure OperationId where
  owner : InstanceRef
  key : OperationKey
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

structure OperationToken where
  operation : OperationId
  revision : Nat
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

structure Operations where
  nextRevision : Nat := 0
  active : List OperationToken := []
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

namespace Operations

def accepts (state : Operations) (token : OperationToken) : Bool :=
  state.active.any (· == token)

def cancel (state : Operations) (operation : OperationId) :
    Operations × List OperationToken :=
  ({ state with active := state.active.filter (fun token => token.operation != operation) },
    state.active.filter (fun token => token.operation == operation))

def start (state : Operations) (operation : OperationId) :
    Operations × OperationToken × List OperationToken :=
  let (state, cancelled) := state.cancel operation
  let token := OperationToken.mk operation state.nextRevision
  ({ state with nextRevision := state.nextRevision + 1, active := token :: state.active },
    token, cancelled)

def complete (state : Operations) (token : OperationToken) : Operations × Bool :=
  if state.accepts token then
    ((state.cancel token.operation).1, true)
  else
    (state, false)

def retainLive (state : Operations) (owners : Ownership) :
    Operations × List OperationToken :=
  ({ state with active := state.active.filter (fun token => owners.isLive token.operation.owner) },
    state.active.filter (fun token => !owners.isLive token.operation.owner))

def acceptsLive (state : Operations) (owners : Ownership) (token : OperationToken) : Bool :=
  owners.isLive token.operation.owner && state.accepts token

end Operations

end Web.Runtime
