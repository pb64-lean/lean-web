import Compiler.Profile
import Core.Effect

namespace Web.Compiler.Capability

structure Provider (effects : EffectSig) (domain : TargetDomain) where
  encode : effects.Operation → Except String String
  success : (operation : effects.Operation) → String → Except String (effects.Result operation)
  failure : (operation : effects.Operation) → String → Except String (effects.Error operation)

def encodeValues (provider : Provider effects domain) (operation : effects.Operation) : Array String :=
  match provider.encode operation with | .ok value => #[value] | .error _ => #[]

def encodeErrors (provider : Provider effects domain) (operation : effects.Operation) : Array String :=
  match provider.encode operation with | .ok _ => #[] | .error error => #[error]

def successValues (provider : Provider effects domain) (operation : effects.Operation) (value : String) :
    Array (effects.Result operation) :=
  match provider.success operation value with | .ok value => #[value] | .error _ => #[]

def successErrors (provider : Provider effects domain) (operation : effects.Operation) (value : String) :
    Array String :=
  match provider.success operation value with | .ok _ => #[] | .error error => #[error]

def failureValues (provider : Provider effects domain) (operation : effects.Operation) (value : String) :
    Array (effects.Error operation) :=
  match provider.failure operation value with | .ok value => #[value] | .error _ => #[]

def failureErrors (provider : Provider effects domain) (operation : effects.Operation) (value : String) :
    Array String :=
  match provider.failure operation value with | .ok _ => #[] | .error error => #[error]

end Web.Compiler.Capability
