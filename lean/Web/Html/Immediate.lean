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

end Web.Html.Immediate
