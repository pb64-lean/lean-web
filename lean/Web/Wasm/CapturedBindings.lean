import Wasm.Input

namespace Web.Wasm

private def member? (name : String) : Codec.Value → Option Codec.Value
  | .object fields => fields.find? (·.1 == name) |>.map Prod.snd
  | _ => none

private def scopeOf (inherited : String) (value : Codec.Value) : String :=
  match member? "owner" value >>= member? "session", member? "owner" value >>= member? "generation" with
  | some (.string session), some (.string generation) => "component:" ++ session ++ ":" ++ generation
  | _, _ => inherited

private def ownScope (scope : String) (value : Codec.Value) : List (String × String) :=
  match member? "binding" value with
  | some (.string address) => [(address, scope)]
  | _ => []

private def collectScopes (fuel : Nat) (inherited : String) (value : Codec.Value) :
    List (String × String) :=
  match fuel with
  | 0 => []
  | fuel + 1 => Id.run do
      let scope := scopeOf inherited value
      let mut result := ownScope scope value
      for name in ["control", "form"] do
        if let some nested := member? name value then result := result ++ ownScope scope nested
      if let some (.array events) := member? "events" value then
        result := result ++ events.flatMap (ownScope scope)
      if let some (.array children) := member? "children" value then
        result := result ++ children.flatMap (collectScopes fuel scope)
      for name in ["view", "whenTrue", "whenFalse"] do
        if let some nested := member? name value then
          result := result ++ collectScopes fuel scope nested
      return result

def bindingScopes (value : Codec.Value) : List (String × String) :=
  collectScopes 256 "component:root" value

structure CapturedBinding (Msg : Type) where
  token : Nat
  scope : String
  once : Bool
  handler : BindingHandler Msg

structure CapturedBindings (Msg : Type) where
  lastToken : Nat := 0
  entries : Array (CapturedBinding Msg) := #[]

namespace CapturedBindings

private def address : BindingHandler Msg → String
  | .event value _ | .control value _ | .form value _ | .foreign value _ => value

def capture (state : CapturedBindings Msg) (maximum token : Nat) (scope : String)
    (bindings : List (BindingHandler Msg)) (binding : String) (once : Bool) :
    Except String (CapturedBindings Msg) := do
  if maximum == 0 || state.entries.size >= maximum then
    throw "The browser binding capture limit was reached"
  if token <= state.lastToken then throw "Browser binding capture tokens must increase"
  let some handler := bindings.find? (fun candidate => address candidate == binding)
    | throw "The captured browser binding is unavailable"
  return { lastToken := token, entries := state.entries.push ⟨token, scope, once, handler⟩ }

def release (state : CapturedBindings Msg) (token : Nat) : CapturedBindings Msg :=
  { state with entries := state.entries.filter (·.token != token) }

def retain (state : CapturedBindings Msg) (live : String → Bool) : CapturedBindings Msg :=
  { state with entries := state.entries.filter (live ∘ CapturedBinding.scope) }

def dispatch (state : CapturedBindings Msg) (token : Nat) (source : String) :
    Except String (CapturedBindings Msg × List Msg) := do
  if token > state.lastToken then throw "The browser binding capture token was not issued"
  let some entry := state.entries.find? (·.token == token) | return (state, [])
  let messages ← dispatchBindingHandlers [entry.handler] source
  return (if entry.once then state.release token else state, messages)

end CapturedBindings

end Web.Wasm
