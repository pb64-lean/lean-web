import Remote.Bridge
import Http.Protocol
import Compiler.CapabilityTypes

namespace Web.Remote

private def jsonLimits (bytes : Nat) : Codec.Limits :=
  { maxBytes := bytes, maxStringBytes := bytes, maxDepth := 4, maxCollection := 16, maxNodes := 64 }

private def checkedJson (text : String) : Except String Codec.Value :=
  (Codec.parse text (jsonLimits text.utf8ByteSize)).mapError fun error => reprStr error.kind

private def encodeOperation (operation : Operation) : Except String String :=
  let value := Codec.Value.object [
    ("format", .number "1"),
    ("method", .string operation.request.method),
    ("target", .string operation.request.target),
    ("contentType", .string operation.request.contentType),
    ("body", .string (Http.Protocol.encodeBytes operation.request.body)),
    ("keys", (Codec.list Codec.string).encode operation.request.idempotencyKey.toList),
    ("permissions", (Codec.list Codec.string).encode (remoteAuthentication operation).toList),
    ("timeout", Codec.natString.encode operation.timeoutMs),
    ("cancellation", .string (remoteCancellation operation)),
    ("retry", .string (remoteRetry operation)),
    ("attempts", Codec.natString.encode operation.retry.attempts),
    ("responseLimit", Codec.natString.encode operation.responseByteLimit),
    ("targetLimit", Codec.natString.encode operation.targetByteLimit)]
  let bytes := 1024 + 6 * (operation.request.body.size * 2 + operation.request.method.utf8ByteSize +
    operation.request.target.utf8ByteSize + operation.request.contentType.utf8ByteSize +
    ((operation.request.idempotencyKey.toList ++ (remoteAuthentication operation).toList).map String.utf8ByteSize).sum +
    (toString operation.timeoutMs).utf8ByteSize + (toString operation.retry.attempts).utf8ByteSize +
    (toString operation.responseByteLimit).utf8ByteSize + (toString operation.targetByteLimit).utf8ByteSize)
  (Codec.serialize value (jsonLimits bytes)).mapError fun error => reprStr error.kind

private def decodeResponse (operation : Operation) (text : String) : Except String WireResponse := do
  let .array [.string "response", status, .string contentType, .string body] ← checkedJson text
    | throw "Invalid HTTP response payload"
  let status ← Codec.natString.decode status |>.mapError fun error => reprStr error.kind
  unless 200 ≤ status && status < 600 do throw "Invalid HTTP response status"
  return ⟨status, contentType, ← Http.Protocol.decodeBytes body operation.responseByteLimit⟩

def provider : Compiler.Capability.Provider effects .browser where
  encode := encodeOperation
  success := decodeResponse
  failure operation := Http.Protocol.decodeFailure operation.responseByteLimit

end Web.Remote
