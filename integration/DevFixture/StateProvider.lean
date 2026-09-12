import DevFixture.State
import Compiler.CapabilityTypes

namespace Web.Integration.DevStateFixture

def provider : Compiler.Capability.Provider effects .browser where
  encode value := .ok (Nat.repr value)
  success _ value := match value.toNat? with | some value => .ok value | none => .error "expected a natural number"
  failure _ value := .ok value

end Web.Integration.DevStateFixture
