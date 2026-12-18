import Codec.Types
import Forms.Types
import Html.Immediate

namespace Web.Html

inductive Namespace where
  | html
  | svg
  | mathml
  | custom (uri : String)
  deriving DecidableEq, Repr

def Namespace.uri : Namespace → String
  | .html => "http://www.w3.org/1999/xhtml"
  | .svg => "http://www.w3.org/2000/svg"
  | .mathml => "http://www.w3.org/1998/Math/MathML"
  | .custom value => value

def Namespace.isHtml (space : Namespace) : Bool := space.uri == Namespace.html.uri

structure ElementName where
  space : Namespace := .html
  localName : String
  deriving DecidableEq, Repr

structure AttributeName where
  namespaceUri : Option String := none
  localName : String
  deriving DecidableEq, Repr

inductive Attribute where
  | text (name : AttributeName) (value : Option String)
  | boolean (name : AttributeName) (present : Bool)
  deriving DecidableEq, Repr

def Attribute.serializedValue : Attribute → Option String
  | .text _ value => value
  | .boolean _ true => some ""
  | .boolean _ false => none

inductive Property where
  | value (value : String)
  | checked (value : Bool)
  | selected (value : Bool)
  | disabled (value : Bool)
  | readOnly (value : Bool)
  | tabIndex (value : Int)
  | customText (name : String) (value : String)
  | customBoolean (name : String) (value : Bool)
  | customInteger (name : String) (value : Int)
  deriving DecidableEq, Repr

abbrev Utf16Offset := Forms.Utf16Offset
abbrev SelectionDirection := Forms.SelectionDirection
abbrev Selection := Forms.Selection

abbrev Utf16Offset.mk := Forms.Utf16Offset.mk
abbrev SelectionDirection.forward := Forms.SelectionDirection.forward
abbrev SelectionDirection.backward := Forms.SelectionDirection.backward
abbrev SelectionDirection.none := Forms.SelectionDirection.none
abbrev Selection.mk := Forms.Selection.mk

structure EventFacts where
  trusted : Bool := false
  cancelable : Bool := false
  bubbles : Bool := false
  deriving DecidableEq, Repr

structure Modifiers where
  altKey : Bool := false
  controlKey : Bool := false
  metaKey : Bool := false
  shiftKey : Bool := false
  deriving DecidableEq, Repr

structure MouseButtonData where
  facts : EventFacts
  button : Int
  modifiers : Modifiers := {}
  deriving DecidableEq, Repr

structure PointerData extends MouseButtonData where
  timestamp : Float := 0
  buttons : Nat := 0
  clientX : Float := 0
  clientY : Float := 0
  pageX : Float := 0
  pageY : Float := 0
  screenX : Float := 0
  screenY : Float := 0
  offsetX : Float := 0
  offsetY : Float := 0
  movementX : Float := 0
  movementY : Float := 0
  pointerId : Int := 0
  pointerType : String := ""
  isPrimary : Bool := false
  pressure : Float := 0
  tangentialPressure : Float := 0
  tiltX : Float := 0
  tiltY : Float := 0
  twist : Float := 0
  width : Float := 0
  height : Float := 0
  deriving Repr

abbrev ClickData := PointerData

structure WheelData extends PointerData where
  deltaX : Float := 0
  deltaY : Float := 0
  deltaZ : Float := 0
  deltaMode : Nat := 0
  deriving Repr

structure TransferData where
  types : List String := []
  items : List (String × String) := []
  files : List Forms.File := []
  dropEffect : String := "none"
  effectAllowed : String := "uninitialized"
  deriving BEq, DecidableEq, Repr

def TransferData.get? (data : TransferData) (mediaType : String) : Option String :=
  (data.items.find? (·.1 == mediaType)).map Prod.snd

structure DragData extends PointerData where
  dataTransfer : Option TransferData := none
  deriving Repr

structure ClipboardData where
  facts : EventFacts
  clipboard : Option TransferData := none
  deriving DecidableEq, Repr

structure KeyboardData where
  facts : EventFacts
  key : String
  code : String
  repeating : Bool := false
  composing : Bool := false
  modifiers : Modifiers := {}
  deriving DecidableEq, Repr

structure InputData where
  facts : EventFacts
  value : String
  inputType : String
  data : Option String := none
  composing : Bool := false
  selection : Option Selection := none
  files : List Forms.File := []
  checked : Bool := false
  selected : Bool := false
  deriving DecidableEq, Repr

structure CompositionData where
  facts : EventFacts
  data : String
  value : String
  deriving DecidableEq, Repr

structure CustomData extends EventFacts where
  eventType : String := ""
  timestamp : Float := 0
  detail : Codec.Value := .null
  properties : List (String × Codec.Value) := []
  pointer : PointerData := { facts := {}, button := 0 }
  wheel : WheelData := { facts := {}, button := 0 }
  clipboard : Option TransferData := none
  dataTransfer : Option TransferData := none
  files : List Forms.File := []
  input : InputData := { facts := {}, value := "", inputType := "" }
  keyboard : KeyboardData := { facts := {}, key := "", code := "" }
  defaultPrevented : Bool := false

def CustomData.property? (data : CustomData) (name : String) : Option Codec.Value :=
  (data.properties.find? (·.1 == name)).map Prod.snd

structure EventRead where
  name : String
  path : List String
  deriving BEq, DecidableEq, Repr

def EventRead.target (name member : String) : EventRead := ⟨name, ["target", member]⟩

def EventRead.currentTarget (name member : String) : EventRead := ⟨name, ["currentTarget", member]⟩

inductive EventType where
  | click
  | submit
  | input
  | beforeInput
  | change
  | keyDown
  | keyUp
  | focus
  | blur
  | compositionStart
  | compositionUpdate
  | compositionEnd
  | doubleClick | contextMenu
  | mouseDown | mouseUp | mouseMove | mouseEnter | mouseLeave | mouseOver | mouseOut
  | pointerDown | pointerUp | pointerMove | pointerEnter | pointerLeave | pointerOver | pointerOut
  | pointerCancel | gotPointerCapture | lostPointerCapture
  | wheel
  | dragStart | drag | dragEnd | dragEnter | dragLeave | dragOver | drop
  | copy | cut | paste
  | custom (name : String)
  deriving DecidableEq, Repr

def EventType.Payload : EventType → Type
  | .click | .doubleClick | .contextMenu
  | .mouseDown | .mouseUp | .mouseMove | .mouseEnter | .mouseLeave | .mouseOver | .mouseOut
  | .pointerDown | .pointerUp | .pointerMove | .pointerEnter | .pointerLeave | .pointerOver | .pointerOut
  | .pointerCancel | .gotPointerCapture | .lostPointerCapture => PointerData
  | .wheel => WheelData
  | .dragStart | .drag | .dragEnd | .dragEnter | .dragLeave | .dragOver | .drop => DragData
  | .copy | .cut | .paste => ClipboardData
  | .input | .beforeInput | .change => InputData
  | .keyDown | .keyUp => KeyboardData
  | .compositionStart | .compositionUpdate | .compositionEnd => CompositionData
  | .submit | .focus | .blur => EventFacts
  | .custom _ => CustomData

def EventType.name : EventType → String
  | .click => "click"
  | .doubleClick => "dblclick"
  | .contextMenu => "contextmenu"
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
  | .mouseDown => "mousedown" | .mouseUp => "mouseup" | .mouseMove => "mousemove"
  | .mouseEnter => "mouseenter" | .mouseLeave => "mouseleave" | .mouseOver => "mouseover" | .mouseOut => "mouseout"
  | .pointerDown => "pointerdown" | .pointerUp => "pointerup" | .pointerMove => "pointermove"
  | .pointerEnter => "pointerenter" | .pointerLeave => "pointerleave" | .pointerOver => "pointerover" | .pointerOut => "pointerout"
  | .pointerCancel => "pointercancel" | .gotPointerCapture => "gotpointercapture" | .lostPointerCapture => "lostpointercapture"
  | .wheel => "wheel"
  | .dragStart => "dragstart" | .drag => "drag" | .dragEnd => "dragend"
  | .dragEnter => "dragenter" | .dragLeave => "dragleave" | .dragOver => "dragover" | .drop => "drop"
  | .copy => "copy" | .cut => "cut" | .paste => "paste"
  | .custom name => name

inductive EventPhase where
  | capture
  | bubble
  deriving DecidableEq, Repr

inductive Propagation where
  | normal
  | stop
  | stopImmediate
  deriving DecidableEq, Repr

structure EventPolicy where
  phase : EventPhase := .bubble
  passive : Bool := false
  preventDefault : Bool := false
  propagation : Propagation := .normal
  deriving DecidableEq, Repr

def EventPolicy.valid (policy : EventPolicy) : Bool :=
  !(policy.passive && policy.preventDefault)

structure EventBinding (Msg : Type) where
  eventType : EventType
  policy : EventPolicy := {}
  handle : eventType.Payload → Option Msg
  immediate : Immediate.Selector eventType.Payload Msg := .none
  reads : List EventRead := []

def EventBinding.map (f : α → β) (binding : EventBinding α) : EventBinding β :=
  { binding with handle := fun payload => (binding.handle payload).map f
                 immediate := binding.immediate.map f }

structure ComponentBoundary where
  slot : String
  componentType : String
  key : String
  deriving DecidableEq, Repr

inductive ForeignHydration where
  | adopt | replace
  deriving DecidableEq, Repr

structure ForeignBoundary where
  identity : String
  adapter : String
  hydration : ForeignHydration := .adopt
  host : ElementName
  attributes : List Attribute := []
  properties : List Property := []
  deriving DecidableEq, Repr

structure ForeignBinding (Msg : Type) where
  props : Codec.Value := .null
  handle : Option (Codec.Value → Except Codec.Error (Option Msg)) := none

namespace ForeignBinding

def withProps (codec : Web.Codec Props) (value : Props) : ForeignBinding Msg where
  props := codec.encode value

def typed (propsCodec : Web.Codec Props) (resultCodec : Web.Codec Result)
    (props : Props) (handle : Result → Option Msg) : ForeignBinding Msg where
  props := propsCodec.encode props
  handle := some fun value => (resultCodec.decode value).map handle

def map (f : α → β) (binding : ForeignBinding α) : ForeignBinding β :=
  { binding with handle := binding.handle.map fun handle value =>
      (handle value).map fun message => message.map f }

end ForeignBinding

structure SourceLocation where
  file : String
  line : Nat
  column : Nat
  deriving DecidableEq, Repr

end Web.Html
