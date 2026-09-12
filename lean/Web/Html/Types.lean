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

structure Utf16Offset where
  value : Nat
  deriving DecidableEq, Repr

inductive SelectionDirection where
  | forward
  | backward
  | none
  deriving DecidableEq, Repr

structure Selection where
  start : Utf16Offset
  stop : Utf16Offset
  direction : SelectionDirection := .none
  deriving DecidableEq, Repr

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

def EventBinding.map (f : α → β) (binding : EventBinding α) : EventBinding β :=
  { binding with handle := fun payload => (binding.handle payload).map f }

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

structure SourceLocation where
  file : String
  line : Nat
  column : Nat
  deriving DecidableEq, Repr

end Web.Html
