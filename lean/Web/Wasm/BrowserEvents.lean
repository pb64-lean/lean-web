import Wasm.Effect

namespace Web.Wasm.Browser.Events

structure Target where
  value : Option String := none
  checked : Option Bool := none
  selectedIndex : Option String := none
  deriving BEq, Repr

structure Snapshot where
  eventType : String
  bubbles : Bool
  cancelable : Bool
  defaultPrevented : Bool
  timeStamp : String
  target : Option Target := none
  key : Option String := none
  code : Option String := none
  inputType : Option String := none
  data : Option String := none
  pointerType : Option String := none
  repeated : Option Bool := none
  altKey : Option Bool := none
  controlKey : Option Bool := none
  metaKey : Option Bool := none
  shiftKey : Option Bool := none
  composing : Option Bool := none
  button : Option String := none
  buttons : Option String := none
  clientX : Option String := none
  clientY : Option String := none
  deltaX : Option String := none
  deltaY : Option String := none
  detail : Option String := none
  deriving BEq, Repr

inductive SourceTarget where
  | element (selector : String)
  | document
  | window
  deriving BEq, Repr

structure Source where
  target : SourceTarget
  eventType : String
  options : LeanWasm.Application.EventOptions := {}
  deriving BEq, Repr

def effects : EffectSig where
  Operation := Source
  Result _ := Snapshot
  Error _ := String

private abbrev Members := Array (String × LeanWasm.Json.Value)

private def members : LeanWasm.Json.Value → Except String Members
  | .object fields => pure fields
  | _ => throw "A browser event snapshot must be an object"

private def optional (fields : Members) (name : String) : Except String (Option LeanWasm.Json.Value) :=
  match fields.filter (fun field => field.1 == name) with
  | #[] => pure none
  | #[(_, value)] => pure (some value)
  | _ => throw s!"Browser event snapshot field {name} occurs more than once"

private def required (fields : Members) (name : String) : Except String LeanWasm.Json.Value := do
  let some value ← optional fields name
    | throw s!"Browser event snapshot requires field {name}"
  pure value

private def text : LeanWasm.Json.Value → Except String String
  | .string value => pure value
  | _ => throw "Browser event snapshot field must be text"

private def boolean : LeanWasm.Json.Value → Except String Bool
  | .bool value => pure value
  | _ => throw "Browser event snapshot field must be boolean"

private def number : LeanWasm.Json.Value → Except String String
  | .number value => pure value
  | _ => throw "Browser event snapshot field must be numeric"

private def optionalAs (fields : Members) (name : String)
    (decode : LeanWasm.Json.Value → Except String α) : Except String (Option α) := do
  match ← optional fields name with
  | none => pure none
  | some value => some <$> decode value

private def decodeTarget (value : LeanWasm.Json.Value) : Except String Target := do
  let fields ← members value
  return {
    value := ← optionalAs fields "value" text
    checked := ← optionalAs fields "checked" boolean
    selectedIndex := ← optionalAs fields "selectedIndex" number
  }

def Snapshot.decode (source : String) : Except String Snapshot := do
  let fields ← members (← LeanWasm.Json.Parser.parse source)
  return {
    eventType := ← text (← required fields "type")
    bubbles := ← boolean (← required fields "bubbles")
    cancelable := ← boolean (← required fields "cancelable")
    defaultPrevented := ← boolean (← required fields "defaultPrevented")
    timeStamp := ← number (← required fields "timeStamp")
    target := ← optionalAs fields "target" decodeTarget
    key := ← optionalAs fields "key" text
    code := ← optionalAs fields "code" text
    inputType := ← optionalAs fields "inputType" text
    data := ← optionalAs fields "data" text
    pointerType := ← optionalAs fields "pointerType" text
    repeated := ← optionalAs fields "repeat" boolean
    altKey := ← optionalAs fields "altKey" boolean
    controlKey := ← optionalAs fields "ctrlKey" boolean
    metaKey := ← optionalAs fields "metaKey" boolean
    shiftKey := ← optionalAs fields "shiftKey" boolean
    composing := ← optionalAs fields "isComposing" boolean
    button := ← optionalAs fields "button" number
    buttons := ← optionalAs fields "buttons" number
    clientX := ← optionalAs fields "clientX" number
    clientY := ← optionalAs fields "clientY" number
    deltaX := ← optionalAs fields "deltaX" number
    deltaY := ← optionalAs fields "deltaY" number
    detail := ← optionalAs fields "detail" number
  }

private def selector : SourceTarget → String
  | .element value => value
  | .document => LeanWasm.Application.Subscription.documentSelector
  | .window => LeanWasm.Application.Subscription.windowSelector

def interpreter : EffectInterpreter effects where
  task _ := throw "Browser events are subscription sources"
  subscription operation := return {
    selector := selector operation.target
    eventType := operation.eventType
    options := operation.options
    decode := fun source => return .ok (← Snapshot.decode source)
  }

def element (selector eventType : String)
    (options : LeanWasm.Application.EventOptions := {}) : Source :=
  { target := .element selector, eventType, options }

def document (eventType : String) (options : LeanWasm.Application.EventOptions := {}) : Source :=
  { target := .document, eventType, options }

def window (eventType : String) (options : LeanWasm.Application.EventOptions := {}) : Source :=
  { target := .window, eventType, options }

def subscribe (source : Source) (success : Snapshot → Msg) (failure : String → Msg) :
    Subscription effects Msg :=
  { operation := source, success, failure }

end Web.Wasm.Browser.Events
