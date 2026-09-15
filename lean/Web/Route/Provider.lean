import Route.Protocol
import Compiler.CapabilityTypes

namespace Web.Route

def navigationProvider : Compiler.Capability.Provider navigationEffects .browser where
  encode := Protocol.encode
  success := Protocol.success
  failure _ text := Protocol.decode Codec.string text

end Web.Route
