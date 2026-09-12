import BrowserFixture.Program
import Compiler.CapabilityTypes

namespace Web.Integration.BrowserFixture

def provider : Compiler.Capability.Provider effects .browser where
  encode operation := .ok (operationQuery operation)
  success _ value := .ok value
  failure _ value := .ok value

end Web.Integration.BrowserFixture
