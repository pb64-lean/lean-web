import Remote.Bridge
import Compiler.CapabilityTypes

namespace Web.Remote

private def hexDigit (value : Nat) : Char :=
  Char.ofNat (if value < 10 then 48 + value else 87 + value)

private def encodeBytes (bytes : ByteArray) : String :=
  String.ofList (bytes.data.toList.flatMap fun byte =>
    [hexDigit (byte.toNat / 16), hexDigit (byte.toNat % 16)])

private def decodeDigit (value : Char) : Except String Nat :=
  if '0' ≤ value && value ≤ '9' then .ok (value.toNat - 48)
  else if 'a' ≤ value && value ≤ 'f' then .ok (value.toNat - 87)
  else .error "Invalid HTTP byte encoding"

private def decodeBytes (text : String) (limit : Nat) : Except String ByteArray := do
  unless text.utf8ByteSize % 2 == 0 && text.utf8ByteSize / 2 ≤ limit do
    throw "HTTP response bytes exceed the operation limit"
  let mut output := ByteArray.empty
  let mut high : Option Nat := none
  for character in text.toList do
    let digit ← decodeDigit character
    match high with
    | none => high := some digit
    | some first =>
      output := output.push (UInt8.ofNat (first * 16 + digit))
      high := none
  unless high.isNone do throw "Invalid HTTP byte encoding"
  return output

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
    ("body", .string (encodeBytes operation.request.body)),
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
  return ⟨status, contentType, ← decodeBytes body operation.responseByteLimit⟩

private def decodeTransportFailure (operation : Operation) (text : String) : Except String TransportFailure := do
  match ← checkedJson text with
  | .array [.string "network", .string message] => return .network message
  | .array [.string "timeout"] => return .timeout
  | .array [.string "cancelled"] => return .cancelled
  | .array [.string "responseLimit", value] =>
    let limit ← Codec.natString.decode value |>.mapError fun error => reprStr error.kind
    unless limit == operation.responseByteLimit do throw "HTTP response limit mismatch"
    return .responseLimit limit
  | .array [.string "policy", .string message] => return .policy message
  | _ => throw "Invalid HTTP failure payload"

def provider : Compiler.Capability.Provider effects .browser where
  encode := encodeOperation
  success := decodeResponse
  failure := decodeTransportFailure

end Web.Remote
