import NodeFixture.Program
import Compiler.CapabilityTypes

namespace Web.Integration.NodeFixture

def provider : Compiler.Capability.Provider effects .server where
  encode operation :=
    (Codec.encodeText (Codec.pair Codec.string (Codec.pair Codec.string Codec.natString))
      (operationSubject operation, operationKey operation, operationValue operation)).mapError
      fun error => reprStr error.kind
  success _ text :=
    (Codec.natString.decode (.string text)).mapError fun error => reprStr error.kind
  failure _ text := .ok text

end Web.Integration.NodeFixture
