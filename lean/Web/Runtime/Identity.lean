import Std.Data.ExtTreeMap.Basic

namespace Web.Runtime

attribute [local instance] lexOrd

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
  parent : Option InstanceRef := none
  children : Std.ExtTreeMap (String × String) Nat := {}
  private viewVersion : Nat := 0
  private viewDirty : Bool := false
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

def Scope.renderVersion (scope : Scope) : Nat := scope.viewVersion

def Scope.needsRender (scope : Scope) : Bool := scope.viewDirty

inductive OwnershipError where
  | inactiveOwner (owner : InstanceRef)
  | duplicateKey (parent : InstanceRef) (slot key : String)
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

structure Ownership where
  session : Nat
  nextGeneration : Nat
  nextResource : Nat := 0
  byGeneration : Std.ExtTreeMap Nat Scope
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr

namespace Ownership

def root (session : Nat) : InstanceRef := ⟨session, 0, []⟩

def init (session : Nat) : Ownership :=
  { session, nextGeneration := 1, byGeneration := ({} : Std.ExtTreeMap Nat Scope).insert 0 { reference := root session } }

def scopes (state : Ownership) : List Scope := state.byGeneration.values.reverse

def scope? (state : Ownership) (owner : InstanceRef) : Option Scope := do
  let scope ← state.byGeneration[owner.generation]?
  if scope.reference == owner then some scope else none

def rendered (state : Ownership) (owner : InstanceRef) : Ownership :=
  match state.scope? owner with
  | none => state
  | some scope => { state with
      byGeneration := state.byGeneration.insert owner.generation
        { scope with viewVersion := scope.viewVersion + 1, viewDirty := false } }

def deferRender (state : Ownership) (owner : InstanceRef) : Ownership :=
  match state.scope? owner with
  | none => state
  | some scope => { state with
      byGeneration := state.byGeneration.insert owner.generation { scope with viewDirty := true } }

def isLive (state : Ownership) (owner : InstanceRef) : Bool :=
  (state.scope? owner).isSome

def parent? (state : Ownership) (owner : InstanceRef) : Option InstanceRef := do
  let scope ← state.scope? owner
  let parent ← scope.parent
  if state.isLive parent then some parent else none

def child? (state : Ownership) (parent : InstanceRef) (identity : ChildKey) : Option InstanceRef := do
  let parentScope ← state.scope? parent
  let generation ← parentScope.children[(identity.slot, identity.key)]?
  let scope ← state.byGeneration[generation]?
  if scope.reference.session == parent.session && scope.reference.path == parent.path ++ [identity] then
    some scope.reference
  else none

def mount (state : Ownership) (parent : InstanceRef) (child : ChildKey) :
    Except OwnershipError (Ownership × InstanceRef) := do
  let some scope := state.scope? parent | throw (.inactiveOwner parent)
  let identity := (child.slot, child.key)
  if scope.children.contains identity then
    throw (.duplicateKey parent child.slot child.key)
  let reference := InstanceRef.mk state.session state.nextGeneration (parent.path ++ [child])
  let scope := { scope with children := scope.children.insert identity reference.generation }
  return ({ state with
    nextGeneration := state.nextGeneration + 1
    byGeneration := (state.byGeneration.insert parent.generation scope).insert reference.generation
      { reference, parent := some parent } }, reference)

def acquire (state : Ownership) (owner : InstanceRef) :
    Except OwnershipError (Ownership × ResourceRef) := do
  let some scope := state.scope? owner | throw (.inactiveOwner owner)
  let resource := ResourceRef.mk owner state.nextResource
  return ({ state with
    nextResource := state.nextResource + 1
    byGeneration := state.byGeneration.insert owner.generation
      { scope with resources := resource :: scope.resources } }, resource)

def release (state : Ownership) (resource : ResourceRef) : Ownership × Bool :=
  match state.scope? resource.owner with
  | none => (state, false)
  | some scope =>
    let present := scope.resources.contains resource
    let updated := { scope with resources := scope.resources.filter (· != resource) }
    ({ state with byGeneration := state.byGeneration.insert resource.owner.generation updated }, present)

private def removeSubtree (budget : Nat) (scopes : Std.ExtTreeMap Nat Scope) (generation : Nat) :
    Std.ExtTreeMap Nat Scope × List Scope :=
  match budget with
  | 0 => (scopes, [])
  | budget + 1 =>
    match scopes[generation]? with
    | none => (scopes, [])
    | some scope =>
      scope.children.foldl (init := (scopes.erase generation, [scope])) fun (scopes, removed) _ child =>
        let (scopes, descendants) := removeSubtree budget scopes child
        (scopes, descendants.reverseAux removed)

def dispose (state : Ownership) (owner : InstanceRef) : Ownership × List ResourceRef :=
  if state.isLive owner then
    let (remaining, removed) := removeSubtree state.byGeneration.size state.byGeneration owner.generation
    let remaining := match state.parent? owner, owner.path.getLast? with
      | some parent, some child =>
        match remaining[parent.generation]? with
        | some scope => remaining.insert parent.generation
            { scope with children := scope.children.erase (child.slot, child.key) }
        | none => remaining
      | _, _ => remaining
    ({ state with byGeneration := remaining.erase owner.generation },
      (removed.mergeSort (fun left right => left.reference.generation ≥ right.reference.generation)).flatMap (·.resources))
  else
    (state, [])

end Ownership

end Web.Runtime
