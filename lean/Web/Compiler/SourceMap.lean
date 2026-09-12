import Lean.Data.Json.Printer
import Std.Data.HashMap

namespace Web.Compiler.SourceMap

structure Mapping where
  generatedLine : Nat
  generatedColumn : Nat := 0
  file : String
  originalLine : Nat
  originalColumn : Nat := 0
  name : String
  deriving Repr

private def digit (value : Nat) : Char :=
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toList[value]?.getD 'A'

def vlq (value : Int) : Except String String := do
  if value < -(2^31) || value ≥ 2^31 then throw "Source map delta exceeds the signed 32-bit range"
  let mut remaining := if value == -(2^31) then 1
    else value.natAbs * 2 + if value < 0 then 1 else 0
  let mut result := ""
  for _ in [:7] do
    let next := remaining / 32
    result := result.push (digit (remaining % 32 + if next == 0 then 0 else 32))
    if next == 0 then return result
    remaining := next
  throw "Source map delta did not terminate"

def encode (outputFile : String) (mappings : Array Mapping) : Except String String := do
  let mut sources : Array String := #[]
  let mut names : Array String := #[]
  let mut sourceIndices : Std.HashMap String Nat := {}
  let mut nameIndices : Std.HashMap String Nat := {}
  let mut encoded := ""
  let mut generatedLine := 0
  let mut generatedColumn := 0
  let mut originalLine := 0
  let mut originalColumn := 0
  let mut sourceIndex := 0
  let mut nameIndex := 0
  let mut hasSegment := false
  for mapping in mappings do
    if mapping.generatedLine < generatedLine ||
        (mapping.generatedLine == generatedLine && hasSegment && mapping.generatedColumn ≤ generatedColumn) then
      throw "Source map positions must be strictly increasing"
    if [mapping.generatedLine, mapping.generatedColumn, mapping.originalLine, mapping.originalColumn].any (· ≥ 2^31) then
      throw "Source map position exceeds the signed 32-bit range"
    if mapping.generatedLine > generatedLine then
      encoded := encoded ++ String.ofList (List.replicate (mapping.generatedLine - generatedLine) ';')
      generatedColumn := 0
      hasSegment := false
    if hasSegment then encoded := encoded ++ ","
    let nextSource := sourceIndices[mapping.file]?.getD sources.size
    if nextSource == sources.size then
      sources := sources.push mapping.file
      sourceIndices := sourceIndices.insert mapping.file nextSource
    let nextName := nameIndices[mapping.name]?.getD names.size
    if nextName == names.size then
      names := names.push mapping.name
      nameIndices := nameIndices.insert mapping.name nextName
    for (next, current) in [(mapping.generatedColumn, generatedColumn), (nextSource, sourceIndex),
        (mapping.originalLine, originalLine), (mapping.originalColumn, originalColumn), (nextName, nameIndex)] do
      encoded := encoded ++ (← vlq (Int.ofNat next - Int.ofNat current))
    generatedLine := mapping.generatedLine
    generatedColumn := mapping.generatedColumn
    originalLine := mapping.originalLine
    originalColumn := mapping.originalColumn
    sourceIndex := nextSource
    nameIndex := nextName
    hasSegment := true
  return Lean.Json.compress (.mkObj [
    ("version", .num 3), ("file", .str outputFile),
    ("sources", .arr (sources.map Lean.Json.str)),
    ("sourcesContent", .arr (sources.map fun _ => Lean.Json.null)),
    ("names", .arr (names.map Lean.Json.str)), ("mappings", .str encoded)])

end Web.Compiler.SourceMap
