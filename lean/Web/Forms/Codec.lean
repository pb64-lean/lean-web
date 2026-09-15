import Forms.Types
import Codec.Model

namespace Web.Forms

private abbrev Fields := List (String × Web.Codec.Value)

private def fields (value : Web.Codec.Value) : Except String Fields :=
  (Web.Codec.objectFields [] value true).mapError reprStr

private def field (values : Fields) (name : String) : Web.Codec.Value :=
  ((values.find? (·.1 == name)).map Prod.snd).getD .null

private def text : Web.Codec.Value → Except String String
  | .string value => .ok value
  | _ => .error "A form text field must be text"

private def integer : Web.Codec.Value → Except String Int
  | .number value | .string value =>
    match value.toInt? with
    | some value => .ok value
    | none => .error "A form integer field must be integral"
  | _ => .error "A form integer field must be numeric"

private def natural (value : Web.Codec.Value) : Except String Nat := do
  let value ← integer value
  if value < 0 then throw "A form natural field cannot be negative"
  return value.toNat

private def boolean : Web.Codec.Value → Except String Bool
  | .bool value => .ok value
  | _ => .error "A form boolean field must be boolean"

private def list (decode : Web.Codec.Value → Except String α) : Web.Codec.Value → Except String (List α)
  | .array values => values.mapM decode
  | _ => .error "A form collection must be an array"

def File.toValue (file : File) : Web.Codec.Value := .object [
  ("name", .string file.name), ("type", .string file.mediaType),
  ("size", .number (toString file.size)), ("lastModified", .number (toString file.lastModified)),
  ("relativePath", .string file.relativePath), ("handle", match file.handle with
    | none => .null
    | some handle => .object [("slot", .number (toString handle.slot)),
      ("generation", .number (toString handle.generation))])]

def File.decode (value : Web.Codec.Value) : Except String File := do
  let values ← fields value
  let handle ← match field values "handle" with
    | .null => pure none
    | value => do
      let value ← fields value
      let slot ← natural (field value "slot")
      let generation ← natural (field value "generation")
      unless slot < 2^32 && generation < 2^32 do throw "A file handle is out of range"
      pure (some (⟨slot.toUInt32, generation.toUInt32⟩ : FileHandle))
  return {
    name := ← text (field values "name"), mediaType := ← text (field values "type"),
    size := ← natural (field values "size"), lastModified := ← integer (field values "lastModified"),
    relativePath := ← match field values "relativePath" with | .null => pure "" | value => text value
    handle }

private def selectionValue (selection : Option Selection) : Web.Codec.Value := match selection with
  | none => .null
  | some value => .object [
    ("start", .number (toString value.start.value)), ("stop", .number (toString value.stop.value)),
    ("direction", .string (match value.direction with | .forward => "forward" | .backward => "backward" | .none => "none"))]

private def decodeSelection : Web.Codec.Value → Except String (Option Selection)
  | .null => pure none
  | value => do
    let values ← fields value
    let direction ← match ← text (field values "direction") with
      | "forward" => pure SelectionDirection.forward
      | "backward" => pure .backward
      | "none" => pure .none
      | _ => throw "Unknown selection direction"
    pure (some ⟨⟨← natural (field values "start")⟩, ⟨← natural (field values "stop")⟩, direction⟩)

private def domPointValue (point : DomPoint) : Web.Codec.Value := .object [
  ("path", .array (point.path.map fun value => .number (toString value))),
  ("offset", .number (toString point.offset))]

private def domSelectionValue (selection : Option DomSelection) : Web.Codec.Value := match selection with
  | none => .null
  | some value => .object [("anchor", domPointValue value.anchor), ("focus", domPointValue value.focus)]

private def decodeDomSelection : Web.Codec.Value → Except String (Option DomSelection)
  | .null => pure none
  | value => do
    let values ← fields value
    let point (value : Web.Codec.Value) : Except String DomPoint := do
      let values ← fields value
      let path ← list natural (field values "path")
      unless path.length ≤ 256 do throw "Editable selection exceeds the depth limit"
      return {path, offset := ← natural (field values "offset")}
    return some {anchor := ← point (field values "anchor"), focus := ← point (field values "focus")}

def Snapshot.toValue (snapshot : Snapshot) : Web.Codec.Value :=
  let (kind, value, checked, options, files) := match snapshot.draft with
    | .text value => ("text", value, false, [], [])
    | .markup value => ("markup", value, false, [], [])
    | .checked value => ("checked", "", value, [], [])
    | .options value => ("options", "", false, value, [])
    | .files value => ("files", "", false, [], value)
  .object [
    ("kind", .string kind), ("value", .string value), ("checked", .bool checked),
    ("selectedValues", .array (options.map .string)), ("files", .array (files.map File.toValue)),
    ("selection", selectionValue snapshot.selection),
    ("domSelection", domSelectionValue snapshot.domSelection),
    ("composition", .string (match snapshot.composition with
      | .inactive => "inactive" | .active => "active" | .uncertain => "uncertain")),
    ("capabilities", .object [
      ("draft", .string (match snapshot.capabilities.draft with
        | .text => "text" | .markup => "markup" | .native => "native" | .checked => "checked" | .options => "options" | .files => "files")),
      ("selection", .string (if snapshot.capabilities.selection then "utf16" else "none"))])]

def Snapshot.decode (value : Web.Codec.Value) : Except String Snapshot := do
  let values ← fields value
  let draft ← match ← text (field values "kind") with
    | "text" => pure (Draft.text (← text (field values "value")))
    | "markup" => pure (Draft.markup (← text (field values "value")))
    | "checked" => pure (.checked (← boolean (field values "checked")))
    | "options" => pure (.options (← list text (field values "selectedValues")))
    | "files" => pure (.files (← list File.decode (field values "files")))
    | _ => throw "Unknown control snapshot kind"
  let composition ← match ← text (field values "composition") with
    | "inactive" => pure Composition.inactive
    | "active" => pure .active
    | "uncertain" => pure .uncertain
    | _ => throw "Unknown control composition state"
  let capabilities ← fields (field values "capabilities")
  let capability ← match ← text (field capabilities "draft") with
    | "text" => pure DraftCapability.text
    | "markup" => pure DraftCapability.markup
    | "native" => pure .native
    | "checked" => pure .checked
    | "options" => pure .options
    | "files" => pure .files
    | _ => throw "Unknown control draft capability"
  let selection ← match ← text (field capabilities "selection") with
    | "utf16" => pure true | "none" => pure false
    | _ => throw "Unknown control selection capability"
  return {
    draft
    selection := ← decodeSelection (field values "selection")
    composition
    capabilities := ⟨capability, selection⟩
    domSelection := ← decodeDomSelection (field values "domSelection")
  }

end Web.Forms
