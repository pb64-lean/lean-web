import Worker.Bridge
import Compiler.CapabilityTypes

namespace Web.Worker

private def hexDigit (value : Nat) : Char :=
  Char.ofNat (if value < 10 then 48 + value else 87 + value)

private def encodeBytes (bytes : ByteArray) : String :=
  String.ofList (bytes.data.toList.flatMap fun byte =>
    [hexDigit (byte.toNat / 16), hexDigit (byte.toNat % 16)])

private def decodeDigit (value : Char) : Except String Nat :=
  if '0' ≤ value && value ≤ '9' then .ok (value.toNat - 48)
  else if 'a' ≤ value && value ≤ 'f' then .ok (value.toNat - 87)
  else .error "Invalid worker byte encoding"

private def decodeBytes (text : String) (limit : Nat) : Except String ByteArray := do
  unless text.utf8ByteSize % 2 == 0 && text.utf8ByteSize / 2 ≤ limit do
    throw "Worker response bytes exceed the operation limit"
  let mut output := ByteArray.empty
  let mut high : Option Nat := none
  for character in text.toList do
    let digit ← decodeDigit character
    match high with
    | none => high := some digit
    | some first =>
      output := output.push (UInt8.ofNat (first * 16 + digit))
      high := none
  unless high.isNone do throw "Invalid worker byte encoding"
  return output

private def parseJson (text : String) : Except String Codec.Value :=
  let limits : Codec.Limits := {
    maxBytes := text.utf8ByteSize
    maxStringBytes := text.utf8ByteSize
    maxDepth := 2
    maxCollection := 8
    maxNodes := 16 }
  (Codec.parse text limits).mapError fun error => reprStr error.kind

private def encodeOperation (operation : Operation) : Except String String :=
  let value := Codec.Value.array [.string operation.name, .string (encodeBytes operation.body),
    Codec.natString.encode operation.timeoutMs, Codec.natString.encode operation.responseBytes,
    .string (workerTransfer operation)]
  let size := 128 + 6 * (operation.name.utf8ByteSize + operation.body.size * 2 +
    (toString operation.timeoutMs).utf8ByteSize + (toString operation.responseBytes).utf8ByteSize)
  (Codec.serialize value { maxBytes := size, maxStringBytes := size }).mapError fun error => reprStr error.kind

private def decodeOutcome (operation : Operation) (text : String) : Except String Outcome := do
  let .array [.bool success, .string body] ← parseJson text | throw "Invalid worker outcome"
  return ⟨success, ← decodeBytes body operation.responseBytes⟩

private def decodeFailure (text : String) : Except String TransportFailure := do
  let .array [.string kind, .string message] ← parseJson text | throw "Invalid worker failure"
  match kind with
  | "startup" => return .startup message
  | "crashed" => return .crashed message
  | "protocol" => return .protocol message
  | "clone" => return .clone message
  | "codec" => return .codec { kind := .invalidValue message }
  | "overflow" => return .overflow
  | "timeout" => return .timeout
  | "cancelled" => return .cancelled
  | "disposed" => return .disposed
  | _ => throw "Unknown worker failure"

def provider : Compiler.Capability.Provider effects .browser where
  encode := encodeOperation
  success := decodeOutcome
  failure _ := decodeFailure

end Web.Worker
