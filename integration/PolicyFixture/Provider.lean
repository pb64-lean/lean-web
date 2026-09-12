import PolicyFixture.Program
import Compiler.CapabilityTypes
import Codec.Model

namespace Web.Integration.PolicyFixture

private def decodeJson (codec : Codec α) (text : String) : Except String α :=
  (Codec.decodeText codec text { maxBytes := text.utf8ByteSize, maxStringBytes := text.utf8ByteSize }).mapError fun error => reprStr error.kind

private def encodeOperation (operation : Operation) : Except String String :=
  let value : Codec.Value := match operation with
    | .wait milliseconds => .array [.string "timer", Codec.natString.encode milliseconds]
    | .job value attempt mode => .array [.string "job", Codec.natString.encode value, Codec.natString.encode attempt,
      .string (match mode with | .readOnly => "readOnly" | .idempotent _ => "idempotent"), .string (operationKey operation)]
  (Codec.serialize value).mapError fun error => reprStr error.kind

def provider : Compiler.Capability.Provider effects .browser where
  encode := encodeOperation
  success operation text := match operation with
    | .wait _ => decodeJson Codec.unit text
    | .job .. => decodeJson Codec.natString text
  failure operation text := match operation with
    | .wait _ => .error "Timer operations have no declared failure"
    | .job .. => decodeJson Codec.string text

end Web.Integration.PolicyFixture
