import HttpLean.Encoding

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

def encodeComponent (value : String) : String := HttpLean.Encoding.encodeComponent value

def encodeQueryComponent (value : String) : String := HttpLean.Encoding.encodeQueryComponent value

private def encodingError : HttpLean.Encoding.Error → Error
  | .malformedPercent => .malformedPercent
  | .invalidUtf8 => .invalidUtf8

def decodeComponent (value : String) : Except Error String :=
  (HttpLean.Encoding.decodeComponent value).mapError encodingError

def decodeQueryComponent (value : String) : Except Error String :=
  (HttpLean.Encoding.decodeQueryComponent value).mapError encodingError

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
