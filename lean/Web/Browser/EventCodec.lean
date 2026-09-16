import Browser.Event
import Codec.Model
import Forms.Codec

namespace Web.Browser

private abbrev Fields := List (String × Codec.Value)

private def require (value : Option α) (message : String) : Except String α :=
  match value with
  | some value => .ok value
  | none => .error message

private def fields (value : Codec.Value) : Except String Fields :=
  (Codec.objectFields [] value true).mapError reprStr

private def optional (values : Fields) (name : String) : Option Codec.Value :=
  (values.find? (·.1 == name)).map Prod.snd

private def field (values : Fields) (name : String) : Codec.Value :=
  (optional values name).getD .null

private def text (value : Codec.Value) (fallback : String := "") : Except String String :=
  match value with
  | .null => .ok fallback
  | .string value => .ok value
  | _ => .error "An event text field must be text"

private def boolean : Codec.Value → Except String Bool
  | .null => .ok false
  | .bool value => .ok value
  | _ => .error "An event boolean field must be boolean"

private def decimalText : Codec.Value → Except String String
  | .null => .ok "0"
  | .number value | .string value =>
      if value.utf8ByteSize ≤ 128 && Codec.validNumber value then .ok value
      else .error "An event numeric field must be a finite number"
  | _ => .error "An event numeric field must be numeric"

private def integer (value : Codec.Value) : Except String Int := do
  let source ← decimalText value
  require source.toInt? "An event integer field must be integral"

private def natural (value : Codec.Value) : Except String Nat := do
  let result ← integer value
  if result < 0 then throw "An event natural field cannot be negative"
  pure result.toNat

private def decimal (value : Codec.Value) : Except String Float := do
  let source ← decimalText value
  let negative := source.startsWith "-"
  let source := if negative then source.drop 1 |>.toString else source
  let parts := (source.replace "E" "e").splitOn "e"
  let mantissa := parts.head!
  let exponent : Int ← match parts[1]? with
    | none => pure (0 : Int)
    | some value => do
      let value := if value.startsWith "+" then value.drop 1 |>.toString else value
      require value.toInt? "An event number has an invalid exponent"
  unless -512 ≤ exponent && exponent ≤ 512 do throw "An event number exponent is out of range"
  let fractional := ((mantissa.splitOn ".")[1]?.getD "").length
  let digits ← require (mantissa.replace "." "").toNat? "An event number has an invalid mantissa"
  let exponent := exponent - (fractional : Int)
  let result := Float.ofScientific digits (exponent < 0) exponent.natAbs
  unless result.isFinite do throw "An event number must be finite"
  pure (if negative then -result else result)

private def decodeFile := Forms.File.decode

private def list (decode : Codec.Value → Except String α) : Codec.Value → Except String (List α)
  | .null => .ok []
  | .array values => values.mapM decode
  | _ => .error "An event collection must be an array"

private def transfer : Codec.Value → Except String (Option Html.TransferData)
  | .null => .ok none
  | value => do
    let values ← fields value
    let items ← list (fun value => do
      let item ← fields value
      return (← text (field item "type"), ← text (field item "value"))) (field values "items")
    return some {
      types := ← list (text ·) (field values "types"), items
      files := ← list decodeFile (field values "files"),
      dropEffect := ← text (field values "dropEffect") "none",
      effectAllowed := ← text (field values "effectAllowed") "uninitialized" }

def EventInput.decode (value : Codec.Value) : Except String EventInput := do
  let values ← fields value
  let facts ← match optional values "facts" with
    | some value => fields value
    | none => pure values
  let modifiers ← match optional values "modifiers" with
    | some value => fields value
    | none => pure values
  let target ← match optional values "target" with
    | some (.object values) => pure values
    | _ => pure []
  let selection ← match field values "selection" with
    | .null => pure none
    | value => do
      let selection ← fields value
      let start ← natural (field selection "start")
      let stop ← match field selection "stop" with
        | .null => pure start
        | value => natural value
      let direction ← text (field selection "direction")
      let direction : Html.SelectionDirection := match direction with
        | "forward" => .forward | "backward" => .backward | _ => .none
      pure (some (⟨⟨start⟩, ⟨stop⟩, direction⟩ : Html.Selection))
  let data ← match field values "data" with
    | .null => pure none
    | value => some <$> text value
  return {
    facts := {
      trusted := ← boolean ((optional facts "trusted").getD (field facts "isTrusted")), cancelable := ← boolean (field facts "cancelable")
      bubbles := ← boolean (field facts "bubbles") }
    modifiers := {
      altKey := ← boolean (field modifiers "altKey")
      controlKey := ← boolean ((optional modifiers "controlKey").getD (field modifiers "ctrlKey")),
      metaKey := ← boolean (field modifiers "metaKey"), shiftKey := ← boolean (field modifiers "shiftKey") }
    eventType := ← text (field values "type")
    timestamp := ← decimal ((optional values "timeStamp").getD (field values "timestamp"))
    button := ← integer (field values "button")
    key := ← text (field values "key"), code := ← text (field values "code")
    repeating := ← boolean ((optional values "repeating").getD (field values "repeat"))
    composing := ← boolean ((optional values "composing").getD (field values "isComposing"))
    value := ← text ((optional values "value").getD (field target "value"))
    inputType := ← text (field values "inputType"), data
    compositionData := ← text ((optional values "compositionData").getD (field values "data"))
    selection
    pointer := {
      facts := {}, button := 0
      buttons := ← natural (field values "buttons")
      clientX := ← decimal (field values "clientX"), clientY := ← decimal (field values "clientY")
      pageX := ← decimal (field values "pageX"), pageY := ← decimal (field values "pageY")
      screenX := ← decimal (field values "screenX"), screenY := ← decimal (field values "screenY")
      offsetX := ← decimal (field values "offsetX"), offsetY := ← decimal (field values "offsetY")
      movementX := ← decimal (field values "movementX"), movementY := ← decimal (field values "movementY")
      pointerId := ← integer (field values "pointerId"), pointerType := ← text (field values "pointerType")
      isPrimary := ← boolean (field values "isPrimary")
      pressure := ← decimal (field values "pressure"), tangentialPressure := ← decimal (field values "tangentialPressure")
      tiltX := ← decimal (field values "tiltX"), tiltY := ← decimal (field values "tiltY")
      twist := ← decimal (field values "twist"), width := ← decimal (field values "width"), height := ← decimal (field values "height") }
    deltaX := ← decimal (field values "deltaX"), deltaY := ← decimal (field values "deltaY")
    deltaZ := ← decimal (field values "deltaZ"), deltaMode := ← natural (field values "deltaMode")
    detail := field values "detail"
    properties := ← match field values "properties" with
      | .null => pure []
      | value => fields value
    clipboard := ← transfer (field values "clipboard")
    dataTransfer := ← transfer (field values "dataTransfer")
    files := ← list decodeFile (field values "files")
    defaultPrevented := ← boolean (field values "defaultPrevented")
    checked := ← boolean ((optional values "checked").getD (field target "checked"))
    selected := ← boolean (field values "selected")
    clipboardText := match field values "clipboardText" with
      | .null => none
      | .string value => some value
      | _ => none
  }

def eventInputDecode := EventInput.decode

def eventInputError : Except String EventInput → Array String
  | .error error => #[error]
  | .ok _ => #[]

def eventInputResult : Except String EventInput → EventInput
  | .ok value => value
  | .error _ => {}

end Web.Browser
