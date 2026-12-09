import Wasm.Browser

namespace Web.Wasm.Dom

open LeanWasm.Browser
open LeanWasm.Application (Codec)

structure Property (Value : Type) where
  name : String
  codec : Codec Value

structure Method (Input Output : Type) where
  name : String
  arguments : Codec Input
  result : Codec Output

private def decode (codec : Codec Value) (result : Except HostError String) : Except HostError Value := do
  let source ← result
  (codec.decode source).mapError fun message => {code := .malformed, message}

def read (target : Handle) (property : Property Value) : Task Browser.effects (Except HostError Value) := do
  return decode property.codec (← Browser.domCall target (.read property.name))

def write (target : Handle) (property : Property Value) (value : Value) :
    Task Browser.effects (Except HostError Unit) :=
  Browser.domCall target (.write property.name (property.codec.encode value))

def invoke (target : Handle) (method : Method Input Output) (input : Input) :
    Task Browser.effects (Except HostError Output) := do
  let arguments := method.arguments.encode input
  let .ok (.array _) := LeanWasm.Json.Parser.parse arguments
    | return .error {code := .malformed, message := "DOM method arguments must encode a JSON array"}
  return decode method.result (← Browser.domCall target (.invoke method.name arguments))

def Method.noArgs (name : String) (result : Codec Output) : Method Unit Output where
  name
  arguments := {
    encode _ := "[]"
    decode source := do
      let .array values ← LeanWasm.Json.Parser.parse source | throw "Expected empty arguments"
      if values.isEmpty then pure () else throw "Expected empty arguments"
  }
  result

def Method.oneArg (name : String) (argument : Codec Input) (result : Codec Output) : Method Input Output where
  name
  arguments := {
    encode value := "[" ++ argument.encode value ++ "]"
    decode source := do
      let .array values ← LeanWasm.Json.Parser.parse source | throw "Expected one argument"
      if values.size != 1 then throw "Expected one argument"
      let some value := values[0]? | throw "Expected one argument"
      argument.decode value.encode
  }
  result

structure Rect where
  x : Float
  y : Float
  width : Float
  height : Float
  top : Float
  right : Float
  bottom : Float
  left : Float
  deriving Lean.ToJson, Lean.FromJson

/-- Paths count child nodes from the target; text offsets count UTF-16 units, element offsets count child nodes. -/
structure SelectionPoint where
  path : Array Nat := #[]
  offset : Nat
  deriving BEq, Repr, Lean.ToJson, Lean.FromJson

structure Selection where
  anchor : SelectionPoint
  focus : SelectionPoint
  deriving BEq, Repr, Lean.ToJson, Lean.FromJson

def getSelection (target : Handle) : Task Browser.effects (Except HostError (Option Selection)) := do
  return decode (.json (Option Selection)) (← Browser.domCall target .getSelection)

def setSelection (target : Handle) (selection : Selection) : Task Browser.effects (Except HostError Unit) :=
  Browser.domCall target (.setSelection {
    anchor := {path := selection.anchor.path, offset := selection.anchor.offset}
    focus := {path := selection.focus.path, offset := selection.focus.offset}
  })

def scrollTop : Property Float := ⟨"scrollTop", .json Float⟩
def scrollLeft : Property Float := ⟨"scrollLeft", .json Float⟩
def clientHeight : Property Nat := ⟨"clientHeight", .json Nat⟩
def clientWidth : Property Nat := ⟨"clientWidth", .json Nat⟩
def scrollHeight : Property Nat := ⟨"scrollHeight", .json Nat⟩
def scrollWidth : Property Nat := ⟨"scrollWidth", .json Nat⟩
def value : Property String := ⟨"value", .json String⟩
def currentTime : Property Float := ⟨"currentTime", .json Float⟩
def volume : Property Float := ⟨"volume", .json Float⟩
def paused : Property Bool := ⟨"paused", .json Bool⟩
def focus : Method Unit Unit := .noArgs "focus" .unit
def blur : Method Unit Unit := .noArgs "blur" .unit
def click : Method Unit Unit := .noArgs "click" .unit
def play : Method Unit Unit := .noArgs "play" .unit
def pause : Method Unit Unit := .noArgs "pause" .unit
def getBoundingClientRect : Method Unit Rect := .noArgs "getBoundingClientRect" (.json Rect)

end Web.Wasm.Dom
