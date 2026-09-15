import Wasm.Application
import Wasm.Tree
import Wasm.TreeHydration

namespace Web.Wasm.TreeApplication

open Web.Runtime

structure Settings (family : TreeFamily) (effects : EffectSig) (root : family.Kind) where
  mount : Application.Mount := .document
  program : TreeProgram family effects
  interpreter : EffectInterpreter effects
  application : Web.Browser.Application.Description (family.Props root) (Tree.Snapshot family root)
    (family.Msg root) (family.Output root)
  props : Application.Environment → family.Props root := fun environment =>
    application.props environment.toEnvironment
  resolveProps : Application.Environment → Except String (family.Props root) := fun input => .ok (props input)
  session : Nat := 1
  maxDepth : Nat := 128
  maxQueuedMessages : Nat := 4096
  maxPendingEffects : Nat := 1024
  maxResourceScopes : Nat := 4096
  maxSubscriptions : Nat := 4096
  maxRetainedBindings : Nat := 16384
  maxOutputsPerFrame : Nat := 1024
  maxImmediateMessages : Nat := 4096
  maxRetainedViews : Nat := 1025
  maxCapturedBindings : Nat := 1024
  maxInputChars : Nat := 16 * 1024 * 1024
  maxFrameChars : Nat := 16 * 1024 * 1024
  maxApplicationMessages : Nat := 1024
  hydration : Option (TreeHydration.Settings family root) := none
  initial : Application.Environment → family.Props root → Except String (TreeRuntime family effects) :=
    fun environment props => do
      match hydration with
      | some hydration => hydration.initialize program maxDepth session maxQueuedMessages props environment.bootstrap
      | none =>
        if environment.bootstrap.isSome then throw "This component tree does not accept server state"
        let (runtime, _) ← TreeRuntime.initialize program maxDepth session maxQueuedMessages root props
          |>.mapError reprStr
        pure runtime

def Settings.toProgram (settings : Settings family effects root) :
    Application.ProgramSettings effects InstanceRef (TreeRuntime family effects) (family.Props root)
      (Tree.Snapshot family root) (family.Msg root) (TreeInput family) (family.Output root) where
  mount := settings.mount
  runtime := Tree.programSettings {
    program := settings.program
    interpreter := settings.interpreter
    input := settings.props
    resolveInput := settings.resolveProps
    initial := settings.initial
    initCodec := Application.environmentCodec
    outputCodec := { encode := fun _ => "null", decode := fun _ => throw "Unavailable" }
    session := settings.session
    maxDepth := settings.maxDepth
    maxQueuedMessages := settings.maxQueuedMessages
    maxPendingEffects := settings.maxPendingEffects
    maxResourceScopes := settings.maxResourceScopes
    maxSubscriptions := settings.maxSubscriptions
    maxRetainedBindings := settings.maxRetainedBindings
    maxOutputsPerFrame := settings.maxOutputsPerFrame
    maxImmediateMessages := settings.maxImmediateMessages
    maxRetainedViews := settings.maxRetainedViews
    maxCapturedBindings := settings.maxCapturedBindings
    maxInputChars := settings.maxInputChars
    maxFrameChars := settings.maxFrameChars
  }
  application := settings.application
  snapshot := fun runtime => Tree.rootState root runtime.tree
  message := fun snapshot message => {
    kind := root, target := snapshot.owner, value := .message message
  }
  maxApplicationMessages := settings.maxApplicationMessages

def description (settings : Settings family effects root) :=
  Application.programDescription settings.toProgram

def configuration (settings : Settings family effects root) :=
  Application.programConfiguration settings.toProgram

def create (settings : Settings family effects root) :=
  Application.programCreate settings.toProgram

end Web.Wasm.TreeApplication
