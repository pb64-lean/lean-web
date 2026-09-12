import DevFixture.Program
import Compiler.CapabilityTypes

namespace Web.Integration.DevFixture

def provider : Compiler.Capability.Provider effects .browser where
  encode _ := .ok "unit"
  success _ value := match value.toNat? with | some value => .ok value | none => .error "expected a natural number"
  failure _ value := .ok value

end Web.Integration.DevFixture
