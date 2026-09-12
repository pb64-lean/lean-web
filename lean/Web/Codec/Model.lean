import Codec.Parser
import Codec.Serialize

namespace Web.Codec

def unit : Codec Unit where
  encode _ := .null
  decode
    | .null => .ok ()
    | _ => .error { kind := .expected "null" }

def bool : Codec Bool where
  encode := .bool
  decode
    | .bool value => .ok value
    | _ => .error { kind := .expected "boolean" }

def string : Codec String where
  encode := .string
  decode
    | .string value => .ok value
    | _ => .error { kind := .expected "string" }

def natString : Codec Nat where
  encode value := .string (toString value)
  decode
    | .string text => match text.toNat? with
      | some value => if toString value == text then .ok value
        else .error { kind := .invalidValue "canonical natural decimal expected" }
      | none => .error { kind := .invalidValue "natural decimal expected" }
    | _ => .error { kind := .expected "natural decimal string" }

def intString : Codec Int where
  encode value := .string (toString value)
  decode
    | .string text => match text.toInt? with
      | some value => if toString value == text then .ok value
        else .error { kind := .invalidValue "canonical integer decimal expected" }
      | none => .error { kind := .invalidValue "integer decimal expected" }
    | _ => .error { kind := .expected "integer decimal string" }

def tagged (tag : String) (codec : Codec α) : Codec α where
  encode value := .object [(tag, codec.encode value)]
  decode
    | .object [(key, value)] =>
      if key == tag then (codec.decode value).mapError (Error.at (.field tag))
      else .error { kind := .expected tag }
    | _ => .error { kind := .expected tag }

def nat : Codec Nat := tagged "$nat" natString

def int : Codec Int := tagged "$int" intString

def option (codec : Codec α) : Codec (Option α) where
  encode
    | none => .array []
    | some value => .array [codec.encode value]
  decode
    | .array [] => .ok none
    | .array [value] => ((codec.decode value).map some).mapError (Error.at (.index 0))
    | _ => .error { kind := .expected "optional value array" }

def Internal.decodeList (codec : Codec α) (index : Nat) : List Value → Except Error (List α)
  | [] => .ok []
  | value :: rest => do
    let value ← (codec.decode value).mapError (Error.at (.index index))
    let rest ← decodeList codec (index + 1) rest
    return value :: rest

def list (codec : Codec α) : Codec (List α) where
  encode values := .array (values.map codec.encode)
  decode
    | .array values => Internal.decodeList codec 0 values
    | _ => .error { kind := .expected "array" }

def pair (left : Codec α) (right : Codec β) : Codec (α × β) where
  encode value := .array [left.encode value.1, right.encode value.2]
  decode
    | .array [first, second] => do
      let first ← (left.decode first).mapError (Error.at (.index 0))
      let second ← (right.decode second).mapError (Error.at (.index 1))
      return (first, second)
    | _ => .error { kind := .expected "pair array" }

def sum (left : Codec α) (right : Codec β) : Codec (Sum α β) where
  encode
    | .inl value => .array [.string "left", left.encode value]
    | .inr value => .array [.string "right", right.encode value]
  decode
    | .array [.string "left", value] => ((left.decode value).map Sum.inl).mapError (Error.at (.index 1))
    | .array [.string "right", value] => ((right.decode value).map Sum.inr).mapError (Error.at (.index 1))
    | _ => .error { kind := .expected "sum array" }

def transform (codec : Codec α) (encode : β → α) (decode : α → Except Error β) : Codec β where
  encode value := codec.encode (encode value)
  decode value := (codec.decode value).bind decode

def refined (codec : Codec α) (predicate : α → Prop) [DecidablePred predicate]
    (reason : String) : Codec { value : α // predicate value } where
  encode value := codec.encode value.val
  decode value := do
    let decoded ← codec.decode value
    if valid : predicate decoded then return ⟨decoded, valid⟩
    else throw { kind := .invalidValue reason }

def objectFields (allowed : List String) (value : Value) (allowUnknown : Bool := false) :
    Except Error (List (String × Value)) := do
  let .object fields := value | throw { kind := .expected "object" }
  let mut seen := []
  for (key, _) in fields do
    if seen.contains key then throw { kind := .duplicateField key }
    if !allowUnknown && !allowed.contains key then throw { kind := .unknownField key }
    seen := key :: seen
  return fields

def requiredField (name : String) (codec : Codec α) (fields : List (String × Value)) :
    Except Error α := do
  match fields.filter (fun field => field.1 == name) with
  | [] => throw { kind := .missingField name, path := [.field name] }
  | [(_, value)] => (codec.decode value).mapError (Error.at (.field name))
  | _ => throw { kind := .duplicateField name, path := [.field name] }

def optionalField (name : String) (codec : Codec α) (fields : List (String × Value)) :
    Except Error (Presence α) :=
  match fields.filter (fun field => field.1 == name) with
  | [] => .ok .missing
  | [(_, .null)] => .ok .null
  | [(_, value)] => ((codec.decode value).map Presence.value).mapError (Error.at (.field name))
  | _ => .error { kind := .duplicateField name, path := [.field name] }

def decodeText (codec : Codec α) (text : String) (limits : Limits := {}) : Except Error α := do
  let value ← parse text limits
  codec.decode value

def decodeUtf8 (codec : Codec α) (bytes : ByteArray) (limits : Limits := {}) : Except Error α := do
  let value ← parseUtf8 bytes limits
  codec.decode value

def encodeText (codec : Codec α) (value : α) (limits : Limits := {}) (scriptSafe : Bool := false) :
    Except Error String :=
  serialize (codec.encode value) limits scriptSafe

def Schema.envelope (schema : Schema α) : Codec α where
  encode value := .object [
    ("schema", .string schema.name), ("version", natString.encode schema.version),
    ("value", schema.codec.encode value)]
  decode value := do
    let fields ← objectFields ["schema", "version", "value"] value
    let name ← requiredField "schema" string fields
    let version ← requiredField "version" natString fields
    if name != schema.name || version != schema.version then throw { kind := .schemaMismatch }
    requiredField "value" schema.codec fields

def Schema.encode (schema : Schema α) (value : α) (limits : Limits := {})
    (scriptSafe : Bool := false) : Except Error String :=
  Web.Codec.encodeText schema.envelope value limits scriptSafe

def Schema.decode (schema : Schema α) (text : String) (limits : Limits := {}) : Except Error α :=
  Web.Codec.decodeText schema.envelope text limits

end Web.Codec
