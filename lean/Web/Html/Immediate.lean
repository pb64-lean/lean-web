namespace Web.Html.Immediate

inductive BrowserError where
  | unsupported
  | denied
  | targetMissing
  | invalidArgument
  | failed (message : String)
  deriving DecidableEq, Repr

inductive Failure (Error : Type) where
  | browser (error : BrowserError)
  | invalidResult (message : String)
  | application (error : Error)
  deriving DecidableEq, Repr

inductive FocusTarget where
  | current
  | id (value : String)
  deriving DecidableEq, Repr

structure Capability (Args Value Error : Type) where
  name : String
  encode : Args → String
  decodeValue : String → Except String Value
  decodeError : String → Except String Error

inductive Operation where
  | focus (target : FocusTarget) (preventScroll : Bool)
  | openWindow (url : String)
  | writeClipboard (text : String)
  | extension (name args : String)
  deriving DecidableEq, Repr

structure Action (Value Error : Type) where
  operation : Operation
  decodeValue : String → Except String Value
  decodeError : String → Except String Error

private def unitAction (operation : Operation) : Action Unit Empty :=
  ⟨operation, fun _ => .ok (), fun _ => .error "A built-in action returned an application error"⟩

def Action.focus (target : FocusTarget) (preventScroll : Bool := true) : Action Unit Empty :=
  unitAction (.focus target preventScroll)

def Action.openWindow (url : String) : Action Unit Empty := unitAction (.openWindow url)

def Action.writeClipboard (text : String) : Action Unit Empty := unitAction (.writeClipboard text)

def Action.extension (capability : Capability Args Value Error) (args : Args) : Action Value Error :=
  ⟨.extension capability.name (capability.encode args), capability.decodeValue, capability.decodeError⟩

structure Request (Msg : Type) where
  operation : Operation
  success : String → Option Msg
  failure : String → String → Option Msg

def Request.make (action : Action Value Error) (outcome : Except (Failure Error) Value → Option Msg) :
    Request Msg where
  operation := action.operation
  success value := outcome <| match action.decodeValue value with
    | .ok result => .ok result
    | .error reason => .error (.invalidResult reason)
  failure kind value := outcome <| .error <|
    if kind == "application" then
      match action.decodeError value with
      | .ok error => .application error
      | .error reason => .invalidResult reason
    else if kind == "invalidResult" then .invalidResult value else
      .browser <| match kind with
        | "unsupported" => .unsupported
        | "denied" => .denied
        | "targetMissing" => .targetMissing
        | "invalidArgument" => .invalidArgument
        | _ => .failed value

def Request.map (f : α → β) (request : Request α) : Request β where
  operation := request.operation
  success value := (request.success value).map f
  failure kind value := (request.failure kind value).map f

inductive EventField where
  | trusted
  | cancelable
  | bubbles
  | altKey
  | controlKey
  | metaKey
  | shiftKey
  | button
  | key
  | code
  | repeating
  | composing
  | value
  | inputType
  | data
  | compositionData
  | selectionStart
  | selectionStop
  | selectionDirection
  deriving DecidableEq, Repr

inductive TextPart where
  | literal (value : String)
  | field (eventField : EventField)
  deriving DecidableEq, Repr

structure Text where
  parts : List TextPart
  deriving DecidableEq, Repr

def Text.literal (value : String) : Text := ⟨[.literal value]⟩

def Text.field (eventField : EventField) : Text := ⟨[.field eventField]⟩

def Text.append (left right : Text) : Text := ⟨left.parts ++ right.parts⟩

instance : Coe String Text := ⟨Text.literal⟩
instance : Append Text := ⟨Text.append⟩

inductive FieldTest where
  | equals (field : EventField) (value : String)
  | differs (field : EventField) (value : String)
  | present (field : EventField)
  | absent (field : EventField)
  deriving DecidableEq, Repr

structure Predicate where
  all : List FieldTest := []
  deriving DecidableEq, Repr

def Predicate.matches (predicate : Predicate) (lookup : EventField → Option String) : Bool :=
  predicate.all.all fun test => match test with
    | .equals field value => lookup field == some value
    | .differs field value => lookup field != some value
    | .present field => (lookup field).isSome
    | .absent field => (lookup field).isNone

def Predicate.trusted : Predicate := ⟨[.equals .trusted "true"]⟩

def Text.evaluate (text : Text) (lookup : EventField → Option String) : String :=
  String.join <| text.parts.map fun part => match part with
    | .literal value => value
    | .field field => (lookup field).getD ""

inductive OperationTemplate where
  | focusCurrent (preventScroll : Bool := true)
  | focusId (target : Text) (preventScroll : Bool := true)
  | openWindow (url : Text)
  | writeClipboard (text : Text)
  | extension (name : String) (arguments : Text)
  deriving DecidableEq, Repr

def OperationTemplate.evaluate (template : OperationTemplate)
    (lookup : EventField → Option String) : Operation :=
  match template with
  | .focusCurrent preventScroll => .focus .current preventScroll
  | .focusId target preventScroll => .focus (.id (target.evaluate lookup)) preventScroll
  | .openWindow url => .openWindow (url.evaluate lookup)
  | .writeClipboard text => .writeClipboard (text.evaluate lookup)
  | .extension name arguments => .extension name (arguments.evaluate lookup)

structure ActionTemplate (Value Error : Type) where
  operation : OperationTemplate
  decodeValue : String → Except String Value
  decodeError : String → Except String Error

private def unitTemplate (operation : OperationTemplate) : ActionTemplate Unit Empty :=
  ⟨operation, fun _ => .ok (), fun _ => .error "A built-in action returned an application error"⟩

def ActionTemplate.focusCurrent (preventScroll : Bool := true) : ActionTemplate Unit Empty :=
  unitTemplate (.focusCurrent preventScroll)

def ActionTemplate.focusId (target : Text) (preventScroll : Bool := true) : ActionTemplate Unit Empty :=
  unitTemplate (.focusId target preventScroll)

def ActionTemplate.openWindow (url : Text) : ActionTemplate Unit Empty :=
  unitTemplate (.openWindow url)

def ActionTemplate.writeClipboard (text : Text) : ActionTemplate Unit Empty :=
  unitTemplate (.writeClipboard text)

def ActionTemplate.extension (name : String) (arguments : Text)
    (decodeValue : String → Except String Value) (decodeError : String → Except String Error) :
    ActionTemplate Value Error :=
  ⟨.extension name arguments, decodeValue, decodeError⟩

def ActionTemplate.capability (capability : Capability Args Value Error) (arguments : Args) :
    ActionTemplate Value Error :=
  ⟨.extension capability.name (capability.encode arguments), capability.decodeValue,
    capability.decodeError⟩

def ActionTemplate.textCapability (capability : Capability String Value Error) (arguments : Text) :
    ActionTemplate Value Error :=
  ⟨.extension capability.name arguments, capability.decodeValue, capability.decodeError⟩

structure Rule (Msg : Type) where
  predicate : Predicate := {}
  operation : OperationTemplate
  success : String → Option Msg
  failure : String → String → Option Msg

def Rule.make (action : ActionTemplate Value Error)
    (outcome : Except (Failure Error) Value → Option Msg) (predicate : Predicate := {}) : Rule Msg where
  predicate
  operation := action.operation
  success value := outcome <| match action.decodeValue value with
    | .ok result => .ok result
    | .error reason => .error (.invalidResult reason)
  failure kind value := outcome <| .error <|
    if kind == "application" then
      match action.decodeError value with
      | .ok error => .application error
      | .error reason => .invalidResult reason
    else if kind == "invalidResult" then .invalidResult value else
      .browser <| match kind with
        | "unsupported" => .unsupported
        | "denied" => .denied
        | "targetMissing" => .targetMissing
        | "invalidArgument" => .invalidArgument
        | _ => .failed value

def Rule.request (rule : Rule Msg) (lookup : EventField → Option String) : Request Msg where
  operation := rule.operation.evaluate lookup
  success := rule.success
  failure := rule.failure

def Rule.map (f : α → β) (rule : Rule α) : Rule β where
  predicate := rule.predicate
  operation := rule.operation
  success value := (rule.success value).map f
  failure kind value := (rule.failure kind value).map f

inductive Selector (Payload Msg : Type) where
  | none
  | callback (select : Payload → Option (Request Msg))
  | rules (values : List (Rule Msg))

def Selector.map (f : α → β) : Selector Payload α → Selector Payload β
  | .none => .none
  | .callback select => .callback fun payload => (select payload).map (Request.map f)
  | .rules values => .rules (values.map (Rule.map f))

end Web.Html.Immediate
