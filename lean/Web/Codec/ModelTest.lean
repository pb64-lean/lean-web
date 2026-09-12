import Codec.Model

namespace Web.Codec.Test

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def parsed (text : String) (limits : Limits := {}) : IO Value :=
  match parse text limits with
  | .ok value => pure value
  | .error error => throw (IO.userError s!"Unexpected JSON failure: {repr error}")

private def encoded (value : Value) (limits : Limits := {}) (scriptSafe : Bool := false) : IO String :=
  match serialize value limits scriptSafe with
  | .ok text => pure text
  | .error error => throw (IO.userError s!"Unexpected serialization failure: {repr error}")

private def rejected (text : String) (limits : Limits := {}) (kind : Option ErrorKind := none) : IO Unit :=
  match parse text limits with
  | .ok _ => throw (IO.userError s!"Invalid JSON accepted: {text}")
  | .error error => match kind with
    | none => pure ()
    | some kind => ensure (error.kind == kind) s!"Unexpected JSON error: {repr error}"

private def syntaxCases : IO Unit := do
  for text in ["null", "true", "false", "0", "-0", "1.25", "1e+3", "-12.30E-999",
      "[]", "{}", " [ 1 , true, null ] ", "{\"a\":1,\"b\":[2,3]}",
      "\"snow 雪 🦀 é\"", "\"\\uD83E\\uDD80\\u0000\\b\\f\\r\\n\\t\\/\\\\\\\"\""] do
    let value ← parsed text
    let canonical ← encoded value
    ensure ((← parsed canonical) == value) "JSON syntax round trip changed a value"
  ensure ((← parsed "\"\\uD83E\\uDD80\"") == .string "🦀") "Surrogate pair changed"
  for text in ["", " ", "+1", "01", "-01", ".1", "1.", "1e", "1e+", "--1", "NaN", "Infinity",
      "[1,]", "{\"a\":1,}", "{\"a\" 1}", "true false", "trueX", "[}", "[", "{",
      "\"raw\nline\"", "\"\\x00\"", "\"\\uD800\"", "\"\\uDC00\"", "\"\\uD800\\u0041\"",
      "\"\\uGG00\"", "\"unfinished", "\"\\", "\"\\u12\""] do rejected text
  rejected "{\"a\":1,\"a\":2}" {} (some (.duplicateField "a"))
  rejected "{\"a\":1,\"\\u0061\":2}" {} (some (.duplicateField "a"))
  let safe ← encoded (.string "</script><script>alert(1)</script>\n\"&") {} true
  ensure (!safe.contains "<" && safe.contains "\\u003C") "Inline JSON contains a raw less-than sign"
  ensure ((← parsed safe) == .string "</script><script>alert(1)</script>\n\"&") "Script-safe JSON changed data"
  let invalidUtf8 := ByteArray.mk #[0xC0, 0xAF]
  ensure ((parseUtf8 invalidUtf8).isOk == false) "Invalid UTF-8 accepted"
  ensure ((parseUtf8 ("\"🦀\"".toUTF8)).isOk) "Valid UTF-8 rejected"

private def limitCases : IO Unit := do
  rejected "\"🦀\"" { maxBytes := 5 } (some .byteLimit)
  ensure ((parse "\"🦀\"" { maxBytes := 6 }).isOk) "Exact byte limit rejected"
  rejected "[[0]]" { maxDepth := 1 } (some .depthLimit)
  ensure ((parse "[0]" { maxDepth := 1 }).isOk) "Exact depth limit rejected"
  rejected "[1,2]" { maxCollection := 1 } (some .collectionLimit)
  rejected "{\"a\":1,\"b\":2}" { maxCollection := 1 } (some .collectionLimit)
  rejected "[1,2]" { maxNodes := 2 } (some .nodeLimit)
  ensure ((parse "[1,2]" { maxNodes := 3 }).isOk) "Exact node limit rejected"
  rejected "\"\\uD83E\\uDD80\"" { maxStringBytes := 3 } (some .stringLimit)
  rejected "123" { maxNumberBytes := 2 } (some .numberLimit)
  rejected "null" { maxNodes := 0 } (some .nodeLimit)
  ensure ((parse "null" { maxDepth := 0 }).isOk) "Primitive requires no nesting depth"
  for value in [.number "NaN", .number "01", .object [("a", .null), ("a", .null)]] do
    ensure ((serialize value).isOk == false) "Invalid constructed value serialized"
  let value := Value.object [("雪", .array [.string "a\n🦀", .number "-1.2e3"])]
  let text ← encoded value
  ensure ((serialize value { maxBytes := text.utf8ByteSize }).isOk) "Exact serialized byte limit rejected"
  ensure ((serialize value { maxBytes := text.utf8ByteSize - 1 }).isOk == false) "Serialized byte limit exceeded"
  ensure ((serialize (.string "<") { maxBytes := 7 } true).isOk == false) "Inline JSON byte limit ignored"
  match parse "{\"a\":[0,]}" with
  | .error error => ensure (error.path == [.field "a", .index 1]) "Nested decode path lost"
  | _ => throw (IO.userError "Malformed nested array accepted")

private def roundTrip [BEq α] (codec : Codec α) (value : α) : IO Unit := do
  let text ← match encodeText codec value with
    | .ok text => pure text
    | .error error => throw (IO.userError s!"Codec encoding failed: {repr error}")
  match decodeText codec text with
  | .ok actual => ensure (actual == value) "Codec round trip changed the value"
  | .error error => throw (IO.userError s!"Codec decoding failed: {repr error}")

private def codecCases : IO Unit := do
  for value in [0, 1, 9007199254740993, 18446744073709551616, 10^100] do
    roundTrip nat value
    roundTrip natString value
    roundTrip int (-Int.ofNat value)
    roundTrip intString (-Int.ofNat value)
  ensure ((decodeText nat "9007199254740993").isOk == false) "JSON number accepted as arbitrary precision integer"
  ensure ((decodeText natString "\"01\"").isOk == false) "Noncanonical natural accepted"
  ensure ((decodeText intString "\"-0\"").isOk == false) "Noncanonical integer accepted"
  roundTrip (option (option unit)) (some none)
  roundTrip (option (option unit)) (some (some ()))
  roundTrip (list (pair string int)) [("雪", -123), ("nul\x00", 10^30)]
  roundTrip (sum string bool) (.inl "value")
  roundTrip (sum string bool) (.inr false)
  let refinedNat := refined nat (fun value => value ≤ 10) "maximum exceeded"
  ensure ((decodeText refinedNat "{\"$nat\":\"11\"}").isOk == false) "Invalid refined value constructed"
  let schema : Schema Nat := ⟨"counter", 2, nat⟩
  let text ← match schema.encode 42 with
    | .ok text => pure text
    | .error _ => throw (IO.userError "Schema encoding failed")
  ensure ((schema.decode text).toOption == some 42) "Schema round trip failed"
  ensure (({ schema with version := 3 }.decode text).isOk == false) "Schema version mismatch accepted"
  ensure (({ schema with name := "other" }.decode text).isOk == false) "Schema name mismatch accepted"
  ensure ((objectFields ["a"] (.object [("b", .null)])).isOk == false) "Unknown object field accepted"
  ensure ((objectFields ["a"] (.object [("b", .null)]) true).isOk) "Explicit extension policy ignored"
  ensure ((optionalField "a" string []).toOption == some .missing) "Missing field confused with null"
  ensure ((optionalField "a" string [("a", .null)]).toOption == some .null) "Null field confused with missing"
  ensure ((optionalField "a" string [("a", .string "")]).toOption == some (.value "")) "Empty field lost"
  ensure ((requiredField "a" string [("a", .null), ("a", .null)]).isOk == false) "Duplicate required field accepted"

end Web.Codec.Test

def main : IO Unit := do
  Web.Codec.Test.syntaxCases
  Web.Codec.Test.limitCases
  Web.Codec.Test.codecCases
