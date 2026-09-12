namespace Web.Compiler

inductive TargetDomain where
  | shared
  | browser
  | worker
  | server
  deriving BEq, DecidableEq, Repr

def TargetDomain.label : TargetDomain → String
  | .shared => "shared"
  | .browser => "browser"
  | .worker => "worker"
  | .server => "server"

def TargetDomain.accepts (target implementation : TargetDomain) : Bool :=
  implementation == .shared || target == implementation

def TargetDomain.isExecutable : TargetDomain → Bool
  | .browser | .worker | .server => true
  | .shared => false

structure TargetProfile where
  leanRevision : String
  wordBits : Nat
  runtimeAbi : Nat
  domain : TargetDomain
  deriving BEq, DecidableEq, Repr

structure ProfileMismatch where
  field : String
  expected : String
  actual : String
  deriving BEq, DecidableEq, Repr

def TargetProfile.validateInput (target input : TargetProfile) : Except ProfileMismatch Unit := do
  unless target.leanRevision == input.leanRevision do
    throw ⟨"leanRevision", target.leanRevision, input.leanRevision⟩
  unless target.wordBits == input.wordBits do
    throw ⟨"wordBits", toString target.wordBits, toString input.wordBits⟩
  unless target.runtimeAbi == input.runtimeAbi do
    throw ⟨"runtimeAbi", toString target.runtimeAbi, toString input.runtimeAbi⟩
  unless target.domain == input.domain do
    throw ⟨"domain", target.domain.label, input.domain.label⟩

structure SourceSpan where
  moduleName : String
  startLine : Nat
  startColumn : Nat
  endLine : Nat
  endColumn : Nat
  deriving BEq, DecidableEq, Repr

inductive IntakeFailure where
  | profile (mismatch : ProfileMismatch)
  | emptyRoots
  | missingDefinition
  | incompleteDefinition (dependency : String)
  | cyclicImplementation
  | unsupportedInstruction (kind : String)
  | unsupportedType (kind : String)
  | missingForeignBinding
  | foreignDomain (actual expected : TargetDomain)
  | duplicateForeignBinding
  | emptyForeignSymbol
  | limitExceeded (phase : String) (limit : Nat)
  deriving BEq, DecidableEq, Repr

def IntakeFailure.message : IntakeFailure → String
  | .profile mismatch =>
    s!"incompatible {mismatch.field}: expected {mismatch.expected}, received {mismatch.actual}"
  | .emptyRoots => "at least one entry point is required"
  | .missingDefinition => "compiled IR is unavailable"
  | .incompleteDefinition dependency => s!"definition depends on incomplete declaration {dependency}"
  | .cyclicImplementation => "implementation replacement contains a cycle"
  | .unsupportedInstruction kind => s!"unsupported IR instruction {kind}"
  | .unsupportedType kind => s!"unsupported IR type {kind}"
  | .missingForeignBinding => "foreign implementation is unavailable"
  | .foreignDomain actual expected =>
    s!"foreign implementation belongs to {actual.label}, target is {expected.label}"
  | .duplicateForeignBinding => "foreign implementation is specified more than once"
  | .emptyForeignSymbol => "foreign implementation has an empty runtime symbol"
  | .limitExceeded phase limit => s!"{phase} exceeded its configured limit of {limit}"

structure IntakeDiagnostic where
  entryPoint : String
  symbol : String
  dependencyPath : List String
  source? : Option SourceSpan := none
  failure : IntakeFailure
  deriving BEq, DecidableEq, Repr

def IntakeDiagnostic.message (diagnostic : IntakeDiagnostic) : String :=
  let location := match diagnostic.source? with
    | none => diagnostic.symbol
    | some span => s!"{span.moduleName}:{span.startLine}:{span.startColumn}: {diagnostic.symbol}"
  s!"{location}: {diagnostic.failure.message}; entry {diagnostic.entryPoint}; path " ++
    String.intercalate " -> " diagnostic.dependencyPath

end Web.Compiler
