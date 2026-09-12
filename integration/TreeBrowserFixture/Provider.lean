import TreeBrowserFixture.Program
import Compiler.CapabilityTypes
import Codec.Serialize

namespace Web.Integration.TreeBrowserFixture

def provider : Compiler.Capability.Provider effects .browser where
  encode operation := (Codec.serialize (.array [.string (operationKey operation),
    .string (operationQuery operation)])).mapError fun _ => "Cannot encode search operation"
  success _ value := .ok value
  failure _ value := .ok value

end Web.Integration.TreeBrowserFixture
