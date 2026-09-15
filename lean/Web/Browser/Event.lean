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

private def immediateField (input : EventInput) : Html.Immediate.EventField → Option String
  | .trusted => some (toString input.facts.trusted)
  | .cancelable => some (toString input.facts.cancelable)
  | .bubbles => some (toString input.facts.bubbles)
  | .altKey => some (toString input.modifiers.altKey)
  | .controlKey => some (toString input.modifiers.controlKey)
  | .metaKey => some (toString input.modifiers.metaKey)
  | .shiftKey => some (toString input.modifiers.shiftKey)
  | .button => some (toString input.button)
  | .key => some input.key
  | .code => some input.code
  | .repeating => some (toString input.repeating)
  | .composing => some (toString input.composing)
  | .value => some input.value
  | .inputType => some input.inputType
  | .data => input.data
  | .compositionData => some input.compositionData
  | .selectionStart => input.selection.map (toString ·.start.value)
  | .selectionStop => input.selection.map (toString ·.stop.value)
  | .selectionDirection => input.selection.map fun selection => match selection.direction with
      | .forward => "forward"
      | .backward => "backward"
      | .none => "none"

private def firstImmediateRule (input : EventInput) :
    List (Html.Immediate.Rule Msg) → Nat → Option (Nat × Html.Immediate.Rule Msg)
  | [], _ => none
  | rule :: rest, index =>
      if rule.predicate.matches (immediateField input) then some (index, rule)
      else firstImmediateRule input rest (index + 1)

def eventImmediateRule? (binding : Html.EventBinding Msg) (input : EventInput) :
    Option (Nat × Html.Immediate.Request Msg) :=
  match binding.immediate with
  | .none | .callback _ => none
  | .rules rules => (firstImmediateRule input rules 0).map fun (index, rule) =>
      (index, rule.request (immediateField input))

def eventImmediate (binding : Html.EventBinding Msg) (input : EventInput) :
    Array (Html.Immediate.Request Msg) :=
  match binding.immediate with
  | .none => #[]
  | .callback select => (select (eventPayload input binding.eventType)).toArray
  | .rules _ => (eventImmediateRule? binding input).map Prod.snd |>.toArray

def eventImmediateAt (binding : Html.EventBinding Msg) (input : EventInput) (index : Nat) :
    Except String (Html.Immediate.Request Msg) :=
  match eventImmediateRule? binding input with
  | some (actual, request) =>
      if actual == index then .ok request else .error "Immediate event rule does not match the browser selection"
  | none => .error "Immediate event has no matching declarative rule"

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
