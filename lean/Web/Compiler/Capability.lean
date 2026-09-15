import Compiler.CapabilityTypes
import Core.Plan
import Lean.Environment
import Lean.Util.InstantiateLevelParams

namespace Web.Compiler.Capability

open Lean

structure Declaration where
  name : Name
  module : String
  exportName : String
  deriving Repr

structure Requirement where
  entry : Name
  provider : Declaration
  deriving Repr

private def normalize (env : Environment) (context : LocalContext) (type : Expr) : Except String Expr :=
  match Kernel.whnf env context type with
  | .ok result => .ok result
  | .error _ => .error "effect analysis could not normalize a type"

private def equivalent (env : Environment) (context : LocalContext) (left right : Expr) : Bool :=
  left == right || Kernel.isDefEqGuarded env context left right

private structure Work where
  type : Expr
  context : LocalContext
  path : Name := `_webCapability
  outward : Bool := true
  introduced : Array FVarId := #[]

private structure Collected where
  effects : Array (Bool × Expr) := #[]
  unresolved : Bool := false

private def introduce (context : LocalContext) (name : Name) (type : Expr) (info : BinderInfo)
    (body : Expr) (path : Name) : Work :=
  let id : FVarId := ⟨path⟩
  ⟨body.instantiate1 (.fvar id), context.mkLocalDecl id name type info, path, true, #[]⟩

private def bindArguments (env : Environment) (type : Expr) (arguments : Array Expr)
    (context : LocalContext) : Except String Expr := do
  let mut result := type
  for argument in arguments do
    let .forallE _ _ body _ ← normalize env context result |
      throw "effect analysis encountered an invalid constructor application"
    result := body.instantiate1 argument
  return result

private def collect (env : Environment) (initial : Expr) (context : LocalContext)
    (limit : Nat) (path : Name) (outward : Bool) : Except String Collected := do
  let mut pending : List Work := [⟨initial, context, path, outward, #[]⟩]
  let mut visited : Std.HashSet (Bool × Expr) := {}
  let mut found : Collected := {}
  for _ in [:limit] do
    let item :: rest := pending | return found
    pending := rest
    let type ← normalize env item.context item.type
    let key := match type.getAppFn with
      | .const name _ => match env.find? name with
        | some (.inductInfo info) => mkAppN type.getAppFn (type.getAppArgs.extract 0 info.numParams)
        | _ => type
      | _ => type
    if visited.contains (item.outward, key) then continue
    visited := visited.insert (item.outward, key)
    match type with
    | .lam name domain body info =>
      let next := introduce item.context name domain info body (item.path.str "typeFunction")
      pending := { next with outward := item.outward, introduced := item.introduced } :: pending
    | .forallE name domain body info =>
      if type.getForallBody.isSort then continue
      let next := introduce item.context name domain info body (item.path.str "output")
      pending := ⟨domain, item.context, item.path.str "input", !item.outward, item.introduced⟩ ::
        { next with outward := item.outward, introduced := item.introduced } :: pending
    | .sort _ => pure ()
    | _ =>
      let head := type.getAppFn
      let arguments := type.getAppArgs
      match head with
      | .const name levels =>
        if name == ``Web.Task || name == ``Web.Subscription then
          let some effect := arguments[0]? | throw "effect carrier has no signature"
          if !found.effects.any (fun prior => prior.1 == item.outward && equivalent env item.context effect prior.2) then
            found := { found with effects := found.effects.push (item.outward, effect) }
          for argument in arguments.extract 1 arguments.size do
            pending := ⟨argument, item.context, item.path.str "argument", item.outward, item.introduced⟩ :: pending
        else if name == ``Quot then
          let some carrier := arguments[0]? | throw "effect analysis encountered a quotient without its carrier"
          pending := ⟨carrier, item.context, item.path.str "representative", item.outward, item.introduced⟩ :: pending
        else if let some (.inductInfo info) := env.find? name then
          if info.type.getForallBody.isProp then continue
          for constructor in info.ctors do
            let some (.ctorInfo constructorInfo) := env.find? constructor |
              throw "effect analysis cannot inspect an inductive constructor"
            let constructorType := constructorInfo.type.instantiateLevelParams constructorInfo.levelParams levels
            let fields ← bindArguments env constructorType (arguments.extract 0 info.numParams) item.context
            let mut fields := fields
            let mut fieldContext := item.context
            let mut introduced := item.introduced
            for index in [:constructorInfo.numFields] do
              let .forallE fieldName domain body binder ← normalize env fieldContext fields |
                throw "effect analysis cannot inspect an inductive field"
              let path := Name.num (item.path ++ constructor) index
              pending := ⟨domain, fieldContext, path, item.outward, introduced⟩ :: pending
              let next := introduce fieldContext fieldName domain binder body path
              fields := next.type
              fieldContext := next.context
              if item.outward then introduced := introduced.push ⟨path⟩
        else if let some (.recInfo _) := env.find? name then
          for index in [:arguments.size] do
            let argument := arguments[index]!
            let .ok annotation := Kernel.check env item.context argument |
              throw "effect analysis could not inspect a dependent type branch"
            let annotation ← normalize env item.context annotation
            if annotation.getForallBody.isSort then
              pending := ⟨argument, item.context, Name.num (item.path.str "branch") index,
                item.outward, item.introduced⟩ :: pending
        else if !arguments.isEmpty then
          throw s!"effect analysis cannot establish the result of type function {name}"
      | .fvar _ | .proj .. =>
        if item.outward then found := { found with unresolved := true }
        if item.outward && (head.find? fun value => match value with
            | .fvar id => item.introduced.contains id
            | _ => false).isSome then
          throw s!"escaping constructor payload has an erased unresolved type {type}; expose its typed carrier at the entry boundary"
      | _ => throw "effect analysis encountered an unresolved type"
  if pending.isEmpty then return found
  throw s!"effect type traversal exceeded its configured limit of {limit}"

private def checkTransports (env : Environment) (entry : Name) (limit : Nat) : Except String Unit := do
  let some info := env.find? entry | throw s!"missing typed effect entry {entry}"
  let some value := info.value? | return
  let mut pending : List Work := [{ type := value, context := {}, path := entry }]
  let mut visited : Std.HashSet Expr := {}
  let mut remaining := limit
  while remaining > 0 do
    let item :: rest := pending | return
    pending := rest
    if visited.contains item.type then continue
    visited := visited.insert item.type
    remaining := remaining - 1
    let .ok annotation := Kernel.check env item.context item.type |
      throw "effect analysis could not inspect an erased result value"
    let annotation ← normalize env item.context annotation
    if annotation.isSort then continue
    let .ok kind := Kernel.check env item.context annotation |
      throw "effect analysis could not inspect an erased result type"
    if (← normalize env item.context kind).isProp then continue
    if !annotation.hasFVar && !annotation.getForallBody.hasLooseBVars then continue
    match item.type with
    | .lam name domain body binder =>
      pending := introduce item.context name domain binder body (item.path.str "body") :: pending
    | .letE _ _ value body _ =>
      pending := { type := body.instantiate1 value, context := item.context, path := item.path.str "let" } :: pending
    | .mdata _ value | .proj _ _ value =>
      pending := { type := value, context := item.context, path := item.path.str "value" } :: pending
    | value =>
      let head := value.getAppFn
      let value ← if head.isConstOf ``Eq.ndrec || head.isConstOf ``cast ||
          head.isConstOf ``Eq.mp || head.isConstOf ``Eq.mpr then
        normalize env item.context value
      else pure value
      let head := value.getAppFn
      let arguments := value.getAppArgs
      if head.isConstOf ``Eq.rec && arguments.size >= 6 then
        let carrier ← normalize env item.context arguments[0]!
        if carrier.isSort then
          let .ok source := Kernel.check env item.context arguments[3]! |
            throw "effect analysis could not inspect a transported value"
          let .ok destination := Kernel.check env item.context (mkAppN head (arguments.extract 0 6)) |
            throw "effect analysis could not inspect a transported result"
          unless equivalent env item.context source destination do
            throw "escaping erased result uses equality transport between unresolved runtime types"
      for index in [:arguments.size] do
        pending := { type := arguments[index]!, context := item.context, path := Name.num (item.path.str "argument") index } :: pending
      if let .const name levels := head then
        if let some declaration := env.find? name then
          if let some body := declaration.value? then
            let body := (body.instantiateLevelParams declaration.levelParams levels).beta arguments
            unless visited.contains body do
              pending := { type := body, context := item.context, path := item.path.str "callee" ++ name } :: pending
      else if !arguments.isEmpty && !head.isFVar then
        pending := { type := head, context := item.context, path := item.path.str "function" } :: pending
  unless pending.isEmpty do throw "effect analysis could not establish an erased result within its traversal limit"

private def empty (env : Environment) (effect : Expr) : Bool :=
  equivalent env {} effect (mkConst ``EffectSig.empty) || Id.run do
    let .ok operation := normalize env {} (mkApp (mkConst ``EffectSig.Operation) effect) | return false
    let .const name _ := operation.getAppFn | return false
    let some (.inductInfo info) := env.find? name | return false
    return info.ctors.isEmpty

private def domain (env : Environment) (value : Expr) : Except String TargetDomain := do
  match (← normalize env {} value).getAppFn with
  | .const ``TargetDomain.shared _ => return .shared
  | .const ``TargetDomain.browser _ => return .browser
  | .const ``TargetDomain.worker _ => return .worker
  | .const ``TargetDomain.server _ => return .server
  | _ => throw "effect provider has an unresolved execution target"

private def providerType (env : Environment) (declaration : Declaration) :
    Except String (Expr × TargetDomain) := do
  let some info := env.find? declaration.name | throw s!"missing effect provider {declaration.name}"
  let type ← normalize env {} info.type
  let head := type.getAppFn
  let arguments := type.getAppArgs
  unless head.isConstOf ``Provider && arguments.size == 2 do
    throw s!"{declaration.name} must have type Web.Compiler.Capability.Provider effects target"
  let effect := arguments[0]!
  if effect.hasFVar || effect.hasLooseBVars then throw "effect provider must cover a closed signature"
  if declaration.module.isEmpty || declaration.exportName.isEmpty then
    throw "effect provider requires a declared JavaScript module and export"
  return (effect, ← domain env arguments[1]!)

def analyze (env : Environment) (entries : Array Name) (providers : Array Declaration)
    (target : TargetDomain) (limit : Nat := 10000) : Except String (Array Requirement) := do
  let mut available : Array (Declaration × Expr) := #[]
  for provider in providers do
    let (effect, implementation) ← providerType env provider
    unless target.accepts implementation do
      throw s!"effect provider {provider.name} belongs to {implementation.label}, target is {target.label}"
    if available.any (fun entry => equivalent env {} entry.2 effect) then
      throw s!"more than one effect provider covers {provider.name}"
    available := available.push (provider, effect)
  let mut requirements := #[]
  for entry in entries do
    let some info := env.find? entry | throw s!"missing typed effect entry {entry}"
    let mut result := info.type
    let mut context : LocalContext := {}
    let mut occurrences : Array (Bool × Expr) := #[]
    let mut unresolved := false
    for index in [:limit] do
      let type ← normalize env context result
      match type with
      | .forallE name input body binder =>
        let path := Name.num entry index
        let collected ← (collect env input context limit (path.str "input") false).mapError fun message => s!"{entry}: {message}"
        occurrences := occurrences ++ collected.effects
        unresolved := unresolved || collected.unresolved
        let next := introduce context name input binder body path
        result := next.type
        context := next.context
      | _ => break
    let collected ← (collect env result context limit (entry.str "result") true).mapError fun message => s!"{entry}: {message}"
    occurrences := occurrences ++ collected.effects
    if unresolved || collected.unresolved then
      (checkTransports env entry limit).mapError fun message => s!"{entry}: {message}"
    let supplied := occurrences.filterMap fun (outward, effect) => if outward then none else some effect
    for effect in occurrences.filterMap (fun (outward, effect) => if outward then some effect else none) do
      if effect.hasFVar || effect.hasLooseBVars then
        unless supplied.any (equivalent env context effect) do
          throw s!"{entry}: escaping effect signature is unresolved and is not supplied by an incoming task carrier"
      else if !empty env effect then
        let some (provider, _) := available.find? (fun candidate => equivalent env {} effect candidate.2) |
          throw s!"{entry}: missing effect interpreter for {effect}"
        unless requirements.any (fun required => required.provider.name == provider.name && required.entry == entry) do
          requirements := requirements.push { entry, provider }
  return requirements

end Web.Compiler.Capability
