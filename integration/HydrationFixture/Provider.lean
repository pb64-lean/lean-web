import HydrationFixture.Program
import Compiler.CapabilityTypes

namespace Web.Integration.HydrationFixture

def provider : Compiler.Capability.Provider effects .browser where
  encode operation := .ok (operationRoot operation)
  success _ value := if value.isEmpty then .ok () else .error "Invalid activation result"
  failure _ value := if value.isEmpty then .ok () else .error "Invalid activation failure"

end Web.Integration.HydrationFixture
