import Codec.Model
import Remote.Types

namespace Web.Http.Protocol

private def hexDigit (value : Nat) : Char :=
  Char.ofNat (if value < 10 then 48 + value else 87 + value)

def encodeBytes (bytes : ByteArray) : String :=
  String.ofList (bytes.data.toList.flatMap fun byte =>
    [hexDigit (byte.toNat / 16), hexDigit (byte.toNat % 16)])

private def decodeDigit (value : Char) : Except String Nat :=
  if '0' ≤ value && value ≤ '9' then .ok (value.toNat - 48)
  else if 'a' ≤ value && value ≤ 'f' then .ok (value.toNat - 87)
  else .error "Invalid HTTP byte encoding"

def decodeBytes (text : String) (limit : Nat) : Except String ByteArray := do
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

def jsonLimits (bytes : Nat) : Codec.Limits :=
  { maxBytes := bytes, maxStringBytes := bytes, maxDepth := 4,
    maxCollection := bytes, maxNodes := bytes }

def checkedJson (text : String) (limit : Nat) : Except String Codec.Value :=
  (Codec.parse text (jsonLimits limit)).mapError fun error => reprStr error.kind

def decodeFailure (responseByteLimit : Nat) (text : String) : Except String Remote.TransportFailure := do
  match ← checkedJson text 65536 with
  | .array [.string "network", .string message] => return .network message
  | .array [.string "timeout"] => return .timeout
  | .array [.string "cancelled"] => return .cancelled
  | .array [.string "responseLimit", value] =>
    let limit ← Codec.natString.decode value |>.mapError fun error => reprStr error.kind
    unless limit == responseByteLimit do throw "HTTP response limit mismatch"
    return .responseLimit limit
  | .array [.string "policy", .string message] => return .policy message
  | .array [.string "limit", .string message] => return .limit message
  | _ => throw "Invalid HTTP failure payload"

end Web.Http.Protocol
