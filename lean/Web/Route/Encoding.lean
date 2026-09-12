import Init

namespace Web.Route

inductive Error where
  | malformedPercent
  | invalidUtf8
  | invalidSegment (value : String)
  | invalidTarget
  | invalidValue (value : String)
  | missingQuery (name : String)
  | repeatedQuery (name : String)
  | unknownQuery (name : String)
  | duplicateName (name : String)
  | overlapping (left right : String)
  | invalidPattern (name : String)
  | limitExceeded (part : String) (limit : Nat)
  | unbuildable
  deriving BEq, DecidableEq, Repr

private def digit (value : UInt8) : Char :=
  Char.ofNat (if value < 10 then value.toNat + 48 else value.toNat + 55)

private def hex (value : UInt8) : Option UInt8 :=
  if 48 ≤ value && value ≤ 57 then some (value - 48)
  else if 65 ≤ value && value ≤ 70 then some (value - 55)
  else if 97 ≤ value && value ≤ 102 then some (value - 87)
  else none

private def alphaNumeric (value : UInt8) : Bool :=
  (48 ≤ value && value ≤ 57) || (65 ≤ value && value ≤ 90) || (97 ≤ value && value ≤ 122)

private def encodeByte (form : Bool) (value : UInt8) : String :=
  if alphaNumeric value || [45, 46, 95].contains value ||
      (if form then value == 42 else value == 126) then
    String.singleton (Char.ofNat value.toNat)
  else if form && value == 32 then "+"
  else String.ofList ['%', digit (value / 16), digit (value % 16)]

def encodeComponent (value : String) : String :=
  value.toUTF8.data.foldl (fun text byte => text ++ encodeByte false byte) ""

def encodeQueryComponent (value : String) : String :=
  value.toUTF8.data.foldl (fun text byte => text ++ encodeByte true byte) ""

private def decodeBytes (form : Bool) : List UInt8 → List UInt8 → Except Error (List UInt8)
  | [], previous => .ok previous.reverse
  | 37 :: high :: low :: rest, previous => do
    let some high := hex high | throw .malformedPercent
    let some low := hex low | throw .malformedPercent
    decodeBytes form rest ((high * 16 + low) :: previous)
  | 37 :: _, _ => .error .malformedPercent
  | byte :: rest, previous =>
    decodeBytes form rest ((if form && byte == 43 then 32 else byte) :: previous)

private def decode (form : Bool) (value : String) : Except Error String := do
  let bytes ← decodeBytes form value.toUTF8.data.toList []
  let some decoded := String.fromUTF8? ⟨bytes.toArray⟩ | throw .invalidUtf8
  return decoded

def decodeComponent (value : String) : Except Error String := decode false value

def decodeQueryComponent (value : String) : Except Error String := decode true value

def validSegment (value : String) : Bool :=
  !value.contains '/' && value != "." && value != ".."

structure Segment where
  private mk ::
  value : String
  valid : validSegment value = true
  deriving DecidableEq, Repr

def Segment.ofString (value : String) : Except Error Segment :=
  if valid : validSegment value = true then .ok ⟨value, valid⟩
  else .error (.invalidSegment value)

def splitOnce (value : String) (separator : Char) : String × Option String :=
  let chars := value.toList
  let before := chars.takeWhile (· != separator)
  let suffix := chars.drop before.length
  (String.ofList before, match suffix with
    | [] => none
    | _ :: rest => some (String.ofList rest))

private def normalizeSegments : List String → List String → List String
  | [], previous => previous.reverse
  | segment :: rest, previous =>
    let lower := segment.toLower
    if lower == "." || lower == "%2e" then
      if rest.isEmpty then ("" :: previous).reverse else normalizeSegments rest previous
    else if ["..", ".%2e", "%2e.", "%2e%2e"].contains lower then
      let previous := previous.drop 1
      if rest.isEmpty then ("" :: previous).reverse else normalizeSegments rest previous
    else normalizeSegments rest (segment :: previous)

def parsePath (raw : String) : Except Error (List String) := do
  let raw := if raw.isEmpty then "/" else raw.replace "\\" "/"
  unless raw.startsWith "/" do throw .invalidTarget
  let segments := normalizeSegments (raw.splitOn "/" |>.drop 1) []
  segments.mapM fun raw => do
    let value ← decodeComponent raw
    let _ ← Segment.ofString value
    return value

abbrev QueryEntries := List (String × String)

def parseQuery (raw : String) : Except Error QueryEntries := do
  let mut entries := []
  for part in raw.splitOn "&" do
    if part.isEmpty then continue
    let (name, value) := splitOnce part '='
    entries := entries ++ [(← decodeQueryComponent name, ← decodeQueryComponent (value.getD ""))]
  return entries

def printQuery (entries : QueryEntries) : String :=
  String.intercalate "&" (entries.map fun (name, value) =>
    encodeQueryComponent name ++ "=" ++ encodeQueryComponent value)

structure Target where
  segments : List String
  query : QueryEntries
  deriving BEq, DecidableEq, Repr

structure Limits where
  bytes : Nat := 8192
  segments : Nat := 128
  queryPairs : Nat := 100
  deriving BEq, DecidableEq, Repr

private def cleanInput (value : String) : String :=
  let chars := value.toList.dropWhile (fun char => char.toNat ≤ 32)
  let chars := chars.reverse.dropWhile (fun char => char.toNat ≤ 32) |>.reverse
  String.ofList (chars.filter fun char => char != '\t' && char != '\r' && char != '\n')

def Target.parse (input : String) (limits : Limits := {}) : Except Error Target := do
  if input.utf8ByteSize > limits.bytes then throw (.limitExceeded "URL bytes" limits.bytes)
  let input := cleanInput input
  if input.contains '#' then throw .invalidTarget
  let (path, query) := splitOnce input '?'
  let segments ← parsePath path
  let query ← parseQuery (query.getD "")
  if segments.length > limits.segments then throw (.limitExceeded "path segments" limits.segments)
  if query.length > limits.queryPairs then throw (.limitExceeded "query pairs" limits.queryPairs)
  return ⟨segments, query⟩

def Target.print (target : Target) : String :=
  let path := "/" ++ String.intercalate "/" (target.segments.map encodeComponent)
  let path := if path.startsWith "//" then "/." ++ path else path
  let query := printQuery target.query
  if query.isEmpty then path else path ++ "?" ++ query

end Web.Route
