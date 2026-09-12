import Codec.Types
import Codec.Number

namespace Web.Codec

private structure Cursor where
  input : Array Char
  index : Nat := 0
  byteOffset : Nat := 0
  nodes : Nat := 0

private abbrev Parser (α : Type) := StateT Cursor (Except Error) α

private def fail (kind : ErrorKind) : Parser α := do
  throw ⟨kind, some (← get).byteOffset, []⟩

private def byteWidth (character : Char) : Nat :=
  if character.toNat < 128 then 1
  else if character.toNat < 2048 then 2
  else if character.toNat < 65536 then 3
  else 4

private def peek : Parser (Option Char) := do
  let cursor ← get
  return cursor.input[cursor.index]?

private def take : Parser Char := do
  let cursor ← get
  let some character := cursor.input[cursor.index]? | fail .unexpectedEnd
  set { cursor with index := cursor.index + 1, byteOffset := cursor.byteOffset + byteWidth character }
  return character

private def expect (wanted : Char) : Parser Unit := do
  let some character ← peek | fail .unexpectedEnd
  if character != wanted then fail .unexpectedToken
  else discard take

private def whitespace : Parser Unit := do
  let inputSize := (← get).input.size
  for _ in [:inputSize] do
    match ← peek with
    | some ' ' | some '\t' | some '\n' | some '\r' => discard take
    | _ => return

private def hexDigit (character : Char) : Option Nat :=
  if '0' ≤ character && character ≤ '9' then some (character.toNat - '0'.toNat)
  else if 'a' ≤ character && character ≤ 'f' then some (character.toNat - 'a'.toNat + 10)
  else if 'A' ≤ character && character ≤ 'F' then some (character.toNat - 'A'.toNat + 10)
  else none

private def hexQuad : Parser Nat := do
  let mut value := 0
  for _ in [:4] do
    let character ← take
    let some digit := hexDigit character | fail .invalidEscape
    value := value * 16 + digit
  return value

private def escape : Parser Char := do
  match ← take with
  | '"' => return '"'
  | '\\' => return '\\'
  | '/' => return '/'
  | 'b' => return Char.ofNat 8
  | 'f' => return Char.ofNat 12
  | 'n' => return '\n'
  | 'r' => return '\r'
  | 't' => return '\t'
  | 'u' =>
    let first ← hexQuad
    if 0xD800 ≤ first && first ≤ 0xDBFF then
      expect '\\'
      expect 'u'
      let second ← hexQuad
      if 0xDC00 ≤ second && second ≤ 0xDFFF then
        return Char.ofNat (0x10000 + (first - 0xD800) * 1024 + second - 0xDC00)
      else fail .invalidUnicode
    else if 0xDC00 ≤ first && first ≤ 0xDFFF then fail .invalidUnicode
    else return Char.ofNat first
  | _ => fail .invalidEscape

private def string (limits : Limits) : Parser String := do
  expect '"'
  let mut reversed := []
  let mut bytes := 0
  let inputSize := (← get).input.size
  for _ in [:inputSize + 1] do
    let character ← take
    if character == '"' then return String.ofList reversed.reverse
    let character ← if character == '\\' then escape
      else if character.toNat < 32 then fail .invalidEscape
      else pure character
    bytes := bytes + byteWidth character
    if bytes > limits.maxStringBytes then fail .stringLimit
    reversed := character :: reversed
  fail .unexpectedEnd

private def number (limits : Limits) : Parser Value := do
  let mut reversed := []
  let mut size := 0
  let inputSize := (← get).input.size
  for _ in [:inputSize + 1] do
    match ← peek with
    | some character =>
      if ('0' ≤ character && character ≤ '9') || ['-', '+', '.', 'e', 'E'].contains character then
        if size ≥ limits.maxNumberBytes then fail .numberLimit
        reversed := (← take) :: reversed
        size := size + 1
      else break
    | none => break
  let text := String.ofList reversed.reverse
  if validNumber text then return .number text else fail .invalidNumber

private def literal (text : String) (result : Value) : Parser Value := do
  for character in text.toList do expect character
  return result

private def array (limits : Limits) (child : Parser Value) : Parser Value := do
  expect '['
  whitespace
  if (← peek) == some ']' then
    discard take
    return .array []
  let mut reversed := []
  for index in [:limits.maxCollection + 1] do
    if index ≥ limits.maxCollection then fail .collectionLimit
    let value ← fun cursor => (child cursor).mapError (Error.at (.index index))
    reversed := value :: reversed
    whitespace
    match ← take with
    | ']' => return .array reversed.reverse
    | ',' => whitespace
    | _ => fail .unexpectedToken
  fail .collectionLimit

private def object (limits : Limits) (child : Parser Value) : Parser Value := do
  expect '{'
  whitespace
  if (← peek) == some '}' then
    discard take
    return .object []
  let mut reversed : List (String × Value) := []
  for index in [:limits.maxCollection + 1] do
    if index ≥ limits.maxCollection then fail .collectionLimit
    let key ← string limits
    if reversed.any (fun field => field.1 == key) then fail (.duplicateField key)
    whitespace
    expect ':'
    let value ← fun cursor => (child cursor).mapError (Error.at (.field key))
    reversed := (key, value) :: reversed
    whitespace
    match ← take with
    | '}' => return .object reversed.reverse
    | ',' => whitespace
    | _ => fail .unexpectedToken
  fail .collectionLimit

private def value (limits : Limits) (depth : Nat) : Parser Value := do
  whitespace
  let cursor ← get
  if cursor.nodes ≥ limits.maxNodes then fail .nodeLimit
  set { cursor with nodes := cursor.nodes + 1 }
  match ← peek with
  | none => fail .unexpectedEnd
  | some 'n' => literal "null" .null
  | some 't' => literal "true" (.bool true)
  | some 'f' => literal "false" (.bool false)
  | some '"' => return .string (← string limits)
  | some '[' => match depth with
    | 0 => fail .depthLimit
    | depth + 1 => array limits (value limits depth)
  | some '{' => match depth with
    | 0 => fail .depthLimit
    | depth + 1 => object limits (value limits depth)
  | some character =>
    if character == '-' || ('0' ≤ character && character ≤ '9') then number limits
    else fail .unexpectedToken

def parse (text : String) (limits : Limits := {}) : Except Error Value := do
  if text.utf8ByteSize > limits.maxBytes then throw { kind := .byteLimit }
  let (result, cursor) ← (value limits limits.maxDepth) { input := text.toList.toArray }
  let (_, cursor) ← whitespace cursor
  if cursor.index != cursor.input.size then throw { kind := .unexpectedToken, byteOffset := some cursor.byteOffset }
  return result

def parseUtf8 (bytes : ByteArray) (limits : Limits := {}) : Except Error Value := do
  if bytes.size > limits.maxBytes then throw { kind := .byteLimit }
  let some text := String.fromUTF8? bytes | throw { kind := .invalidUnicode }
  parse text limits

end Web.Codec
