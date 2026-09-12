import Codec.Types
import Codec.Number

namespace Web.Codec

private def escapedSize (text : String) (scriptSafe : Bool) : Nat :=
  text.toList.foldl (fun size character => size +
    if character == '"' || character == '\\' then 2
    else if character.toNat < 32 || (scriptSafe && character == '<') then 6
    else if character.toNat < 128 then 1
    else if character.toNat < 2048 then 2
    else if character.toNat < 65536 then 3
    else 4) 2

def validateValue (value : Value) (limits : Limits := {}) (scriptSafe : Bool := false) :
    Except Error Unit := do
  let mut pending : List (Value × Nat × List PathPart) := [(value, 0, [])]
  let mut bytes := 0
  for visited in [:limits.maxNodes + 1] do
    let (value, depth, path) :: rest := pending | return
    if visited ≥ limits.maxNodes then throw { kind := .nodeLimit, path }
    pending := rest
    match value with
    | .null => bytes := bytes + 4
    | .bool value => bytes := bytes + if value then 4 else 5
    | .number decimal =>
      if decimal.utf8ByteSize > limits.maxNumberBytes then throw { kind := .numberLimit, path }
      if !validNumber decimal then throw { kind := .invalidNumber, path }
      bytes := bytes + decimal.utf8ByteSize
    | .string text =>
      if text.utf8ByteSize > limits.maxStringBytes then throw { kind := .stringLimit, path }
      bytes := bytes + escapedSize text scriptSafe
    | .array values =>
      if depth ≥ limits.maxDepth then throw { kind := .depthLimit, path }
      if values.length > limits.maxCollection then throw { kind := .collectionLimit, path }
      bytes := bytes + 2 + (values.length - 1)
      pending := values.mapIdx (fun index value => (value, depth + 1, path ++ [.index index])) ++ pending
    | .object fields =>
      if depth ≥ limits.maxDepth then throw { kind := .depthLimit, path }
      if fields.length > limits.maxCollection then throw { kind := .collectionLimit, path }
      bytes := bytes + 2 + (fields.length - 1)
      let mut seen := []
      for (key, _) in fields do
        if seen.contains key then throw { kind := .duplicateField key, path }
        seen := key :: seen
        if key.utf8ByteSize > limits.maxStringBytes then throw { kind := .stringLimit, path := path ++ [.field key] }
        bytes := bytes + escapedSize key scriptSafe + 1
      pending := fields.map (fun (key, value) => (value, depth + 1, path ++ [.field key])) ++ pending
    if bytes > limits.maxBytes then throw { kind := .byteLimit, path }
  throw { kind := .nodeLimit }

private def hex (value : Nat) : Char :=
  "0123456789ABCDEF".toList[value % 16]?.getD '0'

private def escapedCharacter (scriptSafe : Bool) (character : Char) : String :=
  if character == '"' then "\\\""
  else if character == '\\' then "\\\\"
  else if character.toNat < 32 || (scriptSafe && character == '<') then
    "\\u00" ++ String.ofList [hex (character.toNat / 16), hex character.toNat]
  else String.singleton character

private def quote (scriptSafe : Bool) (text : String) : String :=
  "\"" ++ String.intercalate "" (text.toList.map (escapedCharacter scriptSafe)) ++ "\""

private def render (scriptSafe : Bool) : Value → String
  | .null => "null"
  | .bool true => "true"
  | .bool false => "false"
  | .number decimal => decimal
  | .string value => quote scriptSafe value
  | .array values => "[" ++ String.intercalate "," (values.map (render scriptSafe)) ++ "]"
  | .object fields =>
    "{" ++ String.intercalate "," (fields.map fun field =>
      quote scriptSafe field.1 ++ ":" ++ render scriptSafe field.2) ++ "}"
termination_by value => sizeOf value
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases field
      simp_all only [Prod.mk.sizeOf_spec]
      omega

def serialize (value : Value) (limits : Limits := {}) (scriptSafe : Bool := false) :
    Except Error String := do
  validateValue value limits scriptSafe
  return render scriptSafe value

end Web.Codec
