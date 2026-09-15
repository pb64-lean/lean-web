import Codec.Model
import Html.Pattern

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

inductive TransferTarget where
  | drag
  | clipboard
  deriving DecidableEq, Repr

inductive DropEffect where
  | none | copy | link | move
  deriving DecidableEq, Repr

inductive DragEffect where
  | none | copy | copyLink | copyMove | link | linkMove | move | all | uninitialized
  deriving DecidableEq, Repr

inductive Operation where
  | focus (target : FocusTarget) (preventScroll : Bool)
  | openWindow (url : String)
  | writeClipboard (text : String)
  | extension (name args : String)
  | preventDefault
  | stopPropagation (immediate : Bool := false)
  | setTransferData (target : TransferTarget) (format value : String)
  | clearTransferData (target : TransferTarget) (format : Option String := none)
  | setDropEffect (effect : DropEffect)
  | setDragEffect (effect : DragEffect)
  | pointerCapture (capture : Bool := true)
  | sequence (operations : List Operation)
  deriving BEq, Repr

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
  | matching (field : EventField) (pattern : Pattern)
  | notMatching (field : EventField) (pattern : Pattern)
  | any (tests : List FieldTest)
  | not (test : FieldTest)
  deriving BEq, Repr

structure Predicate where
  all : List FieldTest := []
  deriving BEq, Repr

def FieldTest.matches (lookup : EventField → Option String) : FieldTest → Bool
  | .equals field value => lookup field == some value
  | .differs field value => lookup field != some value
  | .present field => (lookup field).isSome
  | .absent field => (lookup field).isNone
  | .matching field pattern => (lookup field).any pattern.matches
  | .notMatching field pattern => (lookup field).any (fun value => !pattern.matches value)
  | .any tests => tests.attach.any (fun test => test.val.matches lookup)
  | .not test => !test.matches lookup
termination_by test => sizeOf test
decreasing_by
  all_goals first
    | decreasing_tactic
    | simp_wf
      have smaller := List.sizeOf_lt_of_mem test.property
      omega

def Predicate.matches (predicate : Predicate) (lookup : EventField → Option String) : Bool :=
  predicate.all.all (FieldTest.matches lookup)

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
  | preventDefault
  | stopPropagation (immediate : Bool := false)
  | setTransferData (target : TransferTarget) (format value : Text)
  | clearTransferData (target : TransferTarget) (format : Option Text := none)
  | setDropEffect (effect : DropEffect)
  | setDragEffect (effect : DragEffect)
  | pointerCapture (capture : Bool := true)
  | sequence (operations : List OperationTemplate)
  deriving BEq, Repr

def OperationTemplate.evaluate (template : OperationTemplate)
    (lookup : EventField → Option String) : Operation :=
  match template with
  | .focusCurrent preventScroll => .focus .current preventScroll
  | .focusId target preventScroll => .focus (.id (target.evaluate lookup)) preventScroll
  | .openWindow url => .openWindow (url.evaluate lookup)
  | .writeClipboard text => .writeClipboard (text.evaluate lookup)
  | .extension name arguments => .extension name (arguments.evaluate lookup)
  | .preventDefault => .preventDefault
  | .stopPropagation immediate => .stopPropagation immediate
  | .setTransferData target format value => .setTransferData target (format.evaluate lookup) (value.evaluate lookup)
  | .clearTransferData target format => .clearTransferData target (format.map (·.evaluate lookup))
  | .setDropEffect effect => .setDropEffect effect
  | .setDragEffect effect => .setDragEffect effect
  | .pointerCapture capture => .pointerCapture capture
  | .sequence operations => .sequence (operations.map (·.evaluate lookup))
termination_by sizeOf template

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

def ActionTemplate.preventDefault : ActionTemplate Unit Empty := unitTemplate .preventDefault

def ActionTemplate.stopPropagation (immediate := false) : ActionTemplate Unit Empty :=
  unitTemplate (.stopPropagation immediate)

def ActionTemplate.setTransferData (target : TransferTarget) (format value : Text) : ActionTemplate Unit Empty :=
  unitTemplate (.setTransferData target format value)

def ActionTemplate.clearTransferData (target : TransferTarget) (format : Option Text := none) : ActionTemplate Unit Empty :=
  unitTemplate (.clearTransferData target format)

def ActionTemplate.setDropEffect (effect : DropEffect) : ActionTemplate Unit Empty := unitTemplate (.setDropEffect effect)
def ActionTemplate.setDragEffect (effect : DragEffect) : ActionTemplate Unit Empty := unitTemplate (.setDragEffect effect)
def ActionTemplate.pointerCapture (capture := true) : ActionTemplate Unit Empty := unitTemplate (.pointerCapture capture)

def ActionTemplate.sequence (actions : List (ActionTemplate Unit Empty)) : ActionTemplate Unit Empty :=
  unitTemplate (.sequence (actions.map (·.operation)))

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

def TransferTarget.name : TransferTarget → String
  | .drag => "drag" | .clipboard => "clipboard"

def DropEffect.name : DropEffect → String
  | .none => "none" | .copy => "copy" | .link => "link" | .move => "move"

def DragEffect.name : DragEffect → String
  | .none => "none" | .copy => "copy" | .copyLink => "copyLink" | .copyMove => "copyMove"
  | .link => "link" | .linkMove => "linkMove" | .move => "move" | .all => "all" | .uninitialized => "uninitialized"

def Operation.toValue : Operation → Web.Codec.Value
  | .focus target preventScroll => .object [
      ("kind", .string "focus"), ("target", .string (match target with | .current => "current" | .id _ => "id")),
      ("value", .string (match target with | .current => "" | .id value => value)), ("preventScroll", .bool preventScroll)]
  | .openWindow value => .object [("kind", .string "openWindow"), ("value", .string value)]
  | .writeClipboard value => .object [("kind", .string "writeClipboard"), ("value", .string value)]
  | .extension name value => .object [("kind", .string "extension"), ("name", .string name), ("value", .string value)]
  | .preventDefault => .object [("kind", .string "preventDefault")]
  | .stopPropagation immediate => .object [("kind", .string "stopPropagation"), ("immediate", .bool immediate)]
  | .setTransferData target format value => .object [("kind", .string "setTransferData"),
      ("target", .string target.name), ("format", .string format), ("value", .string value)]
  | .clearTransferData target format => .object [("kind", .string "clearTransferData"),
      ("target", .string target.name), ("format", format.map Web.Codec.Value.string |>.getD .null)]
  | .setDropEffect effect => .object [("kind", .string "setDropEffect"), ("value", .string effect.name)]
  | .setDragEffect effect => .object [("kind", .string "setDragEffect"), ("value", .string effect.name)]
  | .pointerCapture capture => .object [("kind", .string "pointerCapture"), ("capture", .bool capture)]
  | .sequence operations => .object [("kind", .string "sequence"), ("operations", .array (operations.map Operation.toValue))]

end Web.Html.Immediate
