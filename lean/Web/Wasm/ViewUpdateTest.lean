import Wasm.ViewUpdate
import Codec.Serialize

namespace Web.Wasm.ViewUpdateTest

open Codec ViewUpdate

private def ensure (condition : Bool) (label : String) : IO Unit :=
  unless condition do throw (IO.userError label)

private def replace : Value → List Segment → Value → Except String Value
  | _, [], replacement => pure replacement
  | .array values, .index index :: rest, replacement => do
    let some selected := values[index]? | throw "Missing array element"
    let next ← replace selected rest replacement
    pure (.array (values.set index next))
  | .object fields, .field name :: rest, replacement => do
    let some (_, selected) := fields.find? (·.1 == name) | throw "Missing object field"
    let next ← replace selected rest replacement
    pure (.object (fields.map fun (key, value) => (key, if key == name then next else value)))
  | _, _, _ => throw "Invalid change path"

private def apply (before : Value) (changes : List Change) : Except String Value :=
  changes.foldlM (fun value change => replace value change.path change.value) before

private def encoded (value : Value) : IO String :=
  match serialize value { maxBytes := 10000000, maxCollection := 100000, maxNodes := 1000000 } with
  | .ok result => pure result
  | .error error => throw (IO.userError (reprStr error))

private def text (value : String) : Value :=
  .object [("kind", .string "text"), ("value", .string value)]

private def rows (count : Nat) (edit : Option Nat := none) : Value :=
  .object [("kind", .string "fragment"), ("children", .array ((List.range count).map fun index =>
    text (if edit == some index then "changed" else s!"row {index}")))]

private def cases : List Value := [
  .null, .bool false, .bool true, .number "1", .number "1.0", .string "", .string "🦀",
  .array [], .array [.null, .string "text"], .array [.bool true, .string "edit"],
  .object [], .object [("a", .null)], .object [("a", .bool true)],
  .object [("a", .null), ("b", .null)], .object [("b", .null), ("a", .null)],
  .object [("a", .null), ("a", .bool false)],
  .object [("__proto__", .object [("constructor", .null)])], rows 3, rows 3 (some 1)]

def main : IO Unit := do
  for before in cases do
    for after in cases do
      let changes := between before after
      match apply before changes with
      | .ok actual => ensure (actual == after) "Patch did not reconstruct the expected value"
      | .error error => throw (IO.userError error)
  ensure ((between (rows 1000) (rows 1000)).isEmpty) "Unchanged rows need no patch"
  let changes := between (rows 10000) (rows 10000 (some 5432))
  ensure (changes.length == 1) "One edited row requires one change"
  let some change := changes.head? | throw (IO.userError "Missing row change")
  ensure (change.path == [.field "children", .index 5432, .field "value"]) "Row path is incorrect"
  ensure (change.value == .string "changed") "Row value is incorrect"
  let full ← encoded (rows 10000 (some 5432))
  let delta ← encoded (encode 9007199254740993 changes)
  ensure (delta.utf8ByteSize < 200) "Single-row patch grows with unchanged siblings"
  ensure (full.utf8ByteSize > 1000 * delta.utf8ByteSize) "Patch did not reduce the large view payload"
  IO.println s!"View patches passed; 10000 rows: full {full.utf8ByteSize} bytes, patch {delta.utf8ByteSize} bytes"

end Web.Wasm.ViewUpdateTest

def main : IO Unit := Web.Wasm.ViewUpdateTest.main
