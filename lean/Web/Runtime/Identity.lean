namespace Web.Runtime

structure ChildKey where
  slot : String
  componentType : String
  key : String
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

structure InstanceRef where
  session : Nat
  generation : Nat
  path : List ChildKey
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

def pathContains (parent child : List ChildKey) : Bool :=
  match parent, child with
  | [], _ => true
  | _ :: _, [] => false
  | p :: ps, c :: cs => p == c && pathContains ps cs

structure ResourceRef where
  owner : InstanceRef
  serial : Nat
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

structure Scope where
  reference : InstanceRef
  resources : List ResourceRef := []
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

inductive OwnershipError where
  | inactiveOwner (owner : InstanceRef)
  | duplicateKey (parent : InstanceRef) (slot key : String)
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

structure Ownership where
  session : Nat
  nextGeneration : Nat
  nextResource : Nat := 0
  scopes : List Scope
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

namespace Ownership

def root (session : Nat) : InstanceRef := ⟨session, 0, []⟩

def init (session : Nat) : Ownership :=
  { session, nextGeneration := 1, scopes := [⟨root session, []⟩] }

def isLive (state : Ownership) (owner : InstanceRef) : Bool :=
  state.scopes.any (fun scope => scope.reference == owner)

def mount (state : Ownership) (parent : InstanceRef) (child : ChildKey) :
    Except OwnershipError (Ownership × InstanceRef) := do
  if !state.isLive parent then
    throw (.inactiveOwner parent)
  let occupied := state.scopes.any fun scope =>
    match scope.reference.path.reverse with
    | [] => false
    | head :: tail =>
      tail.reverse == parent.path && head.slot == child.slot && head.key == child.key
  if occupied then
    throw (.duplicateKey parent child.slot child.key)
  let reference := InstanceRef.mk state.session state.nextGeneration (parent.path ++ [child])
  return ({ state with
    nextGeneration := state.nextGeneration + 1
    scopes := ⟨reference, []⟩ :: state.scopes }, reference)

def acquire (state : Ownership) (owner : InstanceRef) :
    Except OwnershipError (Ownership × ResourceRef) := do
  if !state.isLive owner then
    throw (.inactiveOwner owner)
  let resource := ResourceRef.mk owner state.nextResource
  return ({ state with
    nextResource := state.nextResource + 1
    scopes := state.scopes.map fun scope =>
      if scope.reference == owner then
        { scope with resources := resource :: scope.resources }
      else scope }, resource)

def release (state : Ownership) (resource : ResourceRef) : Ownership × Bool :=
  let present := state.scopes.any fun scope => scope.resources.contains resource
  ({ state with scopes := state.scopes.map fun scope =>
      { scope with resources := scope.resources.filter (· != resource) } }, present)

def dispose (state : Ownership) (owner : InstanceRef) : Ownership × List ResourceRef :=
  if state.isLive owner then
    let removed := state.scopes.filter fun scope => pathContains owner.path scope.reference.path
    ({ state with scopes := state.scopes.filter fun scope =>
        !pathContains owner.path scope.reference.path }, removed.flatMap (·.resources))
  else
    (state, [])

end Ownership

end Web.Runtime
