import Html.Types

namespace Web.Browser

structure EventInput where
  facts : Html.EventFacts := {}
  modifiers : Html.Modifiers := {}
  button : Int := 0
  key : String := ""
  code : String := ""
  repeating : Bool := false
  composing : Bool := false
  value : String := ""
  inputType : String := ""
  data : Option String := none
  compositionData : String := ""
  selection : Option Html.Selection := none

def eventInputEmpty : EventInput := {}

def eventInputFacts (input : EventInput) (trusted cancelable bubbles : Bool) : EventInput :=
  { input with facts := ⟨trusted, cancelable, bubbles⟩ }

def eventInputModifiers (input : EventInput) (alt control metaKey shift : Bool) : EventInput :=
  { input with modifiers := ⟨alt, control, metaKey, shift⟩ }

def eventInputButton (input : EventInput) (button : Int) : EventInput := { input with button }

def eventInputKeyboard (input : EventInput) (key code : String) (repeating composing : Bool) :
    EventInput := { input with key, code, repeating, composing }

def eventInputValue (input : EventInput) (value : String) : EventInput := { input with value }

def eventInputText (input : EventInput) (inputType data : String) (hasData composing : Bool) :
    EventInput := { input with inputType, data := if hasData then some data else none, composing }

def eventInputSelection (input : EventInput) (start stop : Nat) (direction : String)
    (hasSelection : Bool) : EventInput :=
  let direction := match direction with
    | "forward" => Html.SelectionDirection.forward
    | "backward" => .backward
    | _ => .none
  { input with selection := if hasSelection then some ⟨⟨start⟩, ⟨stop⟩, direction⟩ else none }

def eventInputComposition (input : EventInput) (data value : String) : EventInput :=
  { input with compositionData := data, value }

def eventName (binding : Html.EventBinding Msg) : String :=
  match binding.eventType with
  | .click => "click"
  | .submit => "submit"
  | .input => "input"
  | .beforeInput => "beforeinput"
  | .change => "change"
  | .keyDown => "keydown"
  | .keyUp => "keyup"
  | .focus => "focus"
  | .blur => "blur"
  | .compositionStart => "compositionstart"
  | .compositionUpdate => "compositionupdate"
  | .compositionEnd => "compositionend"
  | .custom name => name

def eventPhase (binding : Html.EventBinding Msg) : String :=
  match binding.policy.phase with
  | .capture => "capture"
  | .bubble => "bubble"

def eventPassive (binding : Html.EventBinding Msg) : Bool := binding.policy.passive

def eventPreventDefault (binding : Html.EventBinding Msg) : Bool := binding.policy.preventDefault

def eventPropagation (binding : Html.EventBinding Msg) : String :=
  match binding.policy.propagation with
  | .normal => "normal"
  | .stop => "stop"
  | .stopImmediate => "stopImmediate"

private def eventPayload (input : EventInput) : (eventType : Html.EventType) → eventType.Payload
  | .click => ⟨input.facts, input.button, input.modifiers⟩
  | .input | .beforeInput | .change =>
      ⟨input.facts, input.value, input.inputType, input.data, input.composing, input.selection⟩
  | .keyDown | .keyUp =>
      ⟨input.facts, input.key, input.code, input.repeating, input.composing, input.modifiers⟩
  | .compositionStart | .compositionUpdate | .compositionEnd =>
      ⟨input.facts, input.compositionData, input.value⟩
  | .submit | .focus | .blur | .custom _ => input.facts

def eventMessages (binding : Html.EventBinding Msg) (input : EventInput) : Array Msg :=
  (binding.handle (eventPayload input binding.eventType)).toArray

def eventImmediate (binding : Html.EventBinding Msg) (input : EventInput) :
    Array (Html.Immediate.Request Msg) :=
  (binding.immediate (eventPayload input binding.eventType)).toArray

def immediateKind (request : Html.Immediate.Request Msg) : String :=
  match request.operation with
  | .focus .. => "focus"
  | .openWindow .. => "openWindow"
  | .writeClipboard .. => "writeClipboard"
  | .extension .. => "extension"

def immediateTarget (request : Html.Immediate.Request Msg) : String :=
  match request.operation with
  | .focus .current _ => "current"
  | .focus (.id _) _ => "id"
  | _ => ""

def immediateValue (request : Html.Immediate.Request Msg) : String :=
  match request.operation with
  | .focus (.id value) _ | .openWindow value | .writeClipboard value => value
  | .extension _ args => args
  | _ => ""

def immediateName (request : Html.Immediate.Request Msg) : String :=
  match request.operation with
  | .extension name _ => name
  | _ => ""

def immediatePreventScroll (request : Html.Immediate.Request Msg) : Bool :=
  match request.operation with
  | .focus _ value => value
  | _ => false

def immediateSuccess (request : Html.Immediate.Request Msg) (value : String) : Array Msg :=
  (request.success value).toArray

def immediateFailure (request : Html.Immediate.Request Msg) (kind value : String) : Array Msg :=
  (request.failure kind value).toArray

end Web.Browser
