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

structure ClickData where
  facts : EventFacts
  button : Int
  modifiers : Modifiers := {}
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
  deriving DecidableEq, Repr

structure CompositionData where
  facts : EventFacts
  data : String
  value : String
  deriving DecidableEq, Repr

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
  | custom (name : String)
  deriving DecidableEq, Repr

def EventType.Payload : EventType → Type
  | .click => ClickData
  | .input | .beforeInput | .change => InputData
  | .keyDown | .keyUp => KeyboardData
  | .compositionStart | .compositionUpdate | .compositionEnd => CompositionData
  | .submit | .focus | .blur | .custom _ => EventFacts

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

def EventBinding.map (f : α → β) (binding : EventBinding α) : EventBinding β :=
  { binding with handle := fun payload => (binding.handle payload).map f
                 immediate := binding.immediate.map f }

structure ComponentBoundary where
  slot : String
  componentType : String
  key : String
  deriving DecidableEq, Repr

structure ForeignBoundary where
  identity : String
  adapter : String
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
