import Codec.Model

namespace Web.Integration.CodecFixture

def errorCode : Codec.ErrorKind → String
  | .byteLimit => "byte-limit"
  | .depthLimit => "depth-limit"
  | .collectionLimit => "collection-limit"
  | .nodeLimit => "node-limit"
  | .stringLimit => "string-limit"
  | .numberLimit => "number-limit"
  | .unexpectedToken => "unexpected-token"
  | .unexpectedEnd => "unexpected-end"
  | .invalidEscape => "invalid-escape"
  | .invalidUnicode => "invalid-unicode"
  | .invalidNumber => "invalid-number"
  | .duplicateField name => "duplicate:" ++ name
  | .missingField name => "missing:" ++ name
  | .unknownField name => "unknown:" ++ name
  | .expected name => "expected:" ++ name
  | .invalidValue reason => "invalid:" ++ reason
  | .schemaMismatch => "schema-mismatch"

def failure (error : Codec.Error) : Array String :=
  #["error", errorCode error.kind, toString (error.byteOffset.getD 0),
    String.intercalate "/" (error.path.map fun part => match part with
      | .field name => name
      | .index index => toString index)]

def summarize (result : Except Codec.Error Codec.Value) : Array String :=
  match result with
  | .error error => failure error
  | .ok value => match Codec.serialize value {} true with
    | .ok text => #["ok", text]
    | .error error => failure error

def inspect (text : String) : Array String := summarize (Codec.parse text)

def inspectUtf8 (bytes : ByteArray) : Array String := summarize (Codec.parseUtf8 bytes)

def inspectLimited (text : String) (bytes depth collection nodes stringBytes numberBytes : Nat) : Array String :=
  summarize (Codec.parse text ⟨bytes, depth, collection, nodes, stringBytes, numberBytes⟩)

def encodeInteger (value : Int) : Array String :=
  match Codec.encodeText Codec.int value with
  | .ok text => #["ok", text]
  | .error error => failure error

def decodeInteger (text : String) : Array String :=
  match Codec.decodeText Codec.int text with
  | .ok value => #["ok", toString value]
  | .error error => failure error

def validateCount (text : String) : Array String :=
  let codec := Codec.refined Codec.nat (fun value => value ≤ 100) "count-limit"
  let schema : Codec.Schema { value : Nat // value ≤ 100 } := ⟨"counter", 1, codec⟩
  match schema.decode text with
  | .ok value => #["ok", toString value.val]
  | .error error => failure error

def corpus : Array String := #[
  "null", "true", "false", "0", "-0", "1.25", "1e+3", "-12.30E-999", "[]", "{}",
  " [ 1 , true, null ] ", "{\"a\":1,\"b\":[2,3]}", "\"snow 雪 🦀 é\"",
  "\"\\uD83E\\uDD80\\u0000\\b\\f\\r\\n\\t\\/\\\\\\\"\"", "\"</script>\"",
  "", " ", "+1", "01", "-01", ".1", "1.", "1e", "1e+", "--1", "NaN", "Infinity",
  "[1,]", "{\"a\":1,}", "{\"a\" 1}", "true false", "trueX", "[}", "[", "{",
  "\"raw\nline\"", "\"\\x00\"", "\"\\uD800\"", "\"\\uDC00\"", "\"\\uD800\\u0041\"",
  "\"\\uGG00\"", "\"unfinished", "\"\\", "\"\\u12\"",
  "{\"a\":1,\"a\":2}", "{\"a\":1,\"\\u0061\":2}", "{\"a\":[0,]}"]

end Web.Integration.CodecFixture
