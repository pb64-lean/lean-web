import Wasm.View

namespace Web.Wasm

open Web.Codec

inductive ImmediateOutcome where
  | success (value : String)
  | failure (kind message : String)

inductive BindingInput where
  | event (binding : String) (input : Browser.EventInput)
  | immediate (binding : String) (rule : Nat) (input : Browser.EventInput)
      (outcome : ImmediateOutcome)
  | control (binding : String) (input : Forms.Observation)
  | form (binding : String) (input : Forms.FormInput)
  | foreign (binding : String) (value : Codec.Value)

private def textError (error : Codec.Error) : String := reprStr error

private def fields (value : Value) : Except String (List (String × Value)) :=
  (Codec.objectFields [] value true).mapError textError

private def valueField (name : String) (values : List (String × Value)) : Except String Value :=
  match values.find? (·.1 == name) with
  | some (_, value) => .ok value
  | none => .error s!"Missing field {name}"

private def stringField (name : String) (values : List (String × Value)) : Except String String := do
  let value ← valueField name values
  (Codec.string.decode value).mapError textError

private def boolField (name : String) (values : List (String × Value)) : Except String Bool := do
  let value ← valueField name values
  (Codec.bool.decode value).mapError textError

private def natField (name : String) (values : List (String × Value)) : Except String Nat := do
  let value ← stringField name values
  match value.toNat? with
  | some number => .ok number
  | none => .error s!"Field {name} must be a natural decimal string"

private def intField (name : String) (values : List (String × Value)) : Except String Int := do
  let value ← stringField name values
  match value.toInt? with
  | some number => .ok number
  | none => .error s!"Field {name} must be an integer decimal string"

private def optionalStringField (name : String) (values : List (String × Value)) : Except String (Option String) := do
  match ← valueField name values with
  | .null => .ok none
  | .string value => .ok (some value)
  | _ => .error s!"Field {name} must be text or null"

private def stringList (value : Value) : Except String (List String) :=
  ((Codec.list Codec.string).decode value).mapError textError

private def decodeSelection : Value → Except String (Option Forms.Selection)
  | .null => .ok none
  | value => do
      let values ← fields value
      let start ← natField "start" values
      let stop ← natField "stop" values
      let direction ← stringField "direction" values
      let direction := match direction with
        | "forward" => Forms.SelectionDirection.forward
        | "backward" => .backward
        | _ => .none
      return some ⟨⟨start⟩, ⟨stop⟩, direction⟩

private def decodeFacts (value : Value) : Except String Html.EventFacts := do
  let values ← fields value
  return ⟨← boolField "trusted" values, ← boolField "cancelable" values,
    ← boolField "bubbles" values⟩

private def decodeModifiers (value : Value) : Except String Html.Modifiers := do
  let values ← fields value
  return ⟨← boolField "altKey" values, ← boolField "controlKey" values,
    ← boolField "metaKey" values, ← boolField "shiftKey" values⟩

private def decodeEvent (value : Value) : Except String Browser.EventInput := do
  let values ← fields value
  return {
    facts := ← decodeFacts (← valueField "facts" values)
    modifiers := ← decodeModifiers (← valueField "modifiers" values)
    button := ← intField "button" values
    key := ← stringField "key" values
    code := ← stringField "code" values
    repeating := ← boolField "repeating" values
    composing := ← boolField "composing" values
    value := ← stringField "value" values
    inputType := ← stringField "inputType" values
    data := ← optionalStringField "data" values
    compositionData := ← stringField "compositionData" values
    selection := ← decodeSelection (← valueField "selection" values)
  }

private def decodeSnapshot (value : Value) : Except String Forms.Snapshot := do
  let values ← fields value
  let kind ← stringField "kind" values
  let draft ← match kind with
    | "checked" => pure (.checked (← boolField "checked" values))
    | "options" => pure (.options (← stringList (← valueField "selectedValues" values)))
    | "text" => pure (.text (← stringField "value" values))
    | _ => throw "Unknown control snapshot kind"
  let composition ← match ← stringField "composition" values with
    | "active" => pure Forms.Composition.active
    | "uncertain" => pure .uncertain
    | "inactive" => pure .inactive
    | _ => throw "Unknown control composition state"
  let capabilityValues ← fields (← valueField "capabilities" values)
  let capability ← match ← stringField "draft" capabilityValues with
    | "native" => pure Forms.DraftCapability.native
    | "checked" => pure .checked
    | "options" => pure .options
    | "files" => pure .files
    | "text" => pure .text
    | _ => throw "Unknown control draft capability"
  let canSelect := (← stringField "selection" capabilityValues) == "utf16"
  return ⟨draft, ← decodeSelection (← valueField "selection" values), composition,
    ⟨capability, canSelect⟩⟩

private def decodeObservation (value : Value) : Except String Forms.Observation := do
  let values ← fields value
  let kind ← match ← stringField "kind" values with
    | "intent" => pure Forms.ObservationKind.intent
    | "compositionStart" => pure .compositionStart
    | "compositionEnd" => pure .compositionEnd
    | "selection" => pure .selection
    | "change" => pure .change
    | "reset" => pure .reset
    | "hydrateAdopt" => pure .hydrateAdopt
    | "blur" => pure .blur
    | "edit" => pure .edit
    | _ => throw "Unknown control observation kind"
  return ⟨← natField "serial" values, kind,
    ← decodeSnapshot (← valueField "snapshot" values),
    ← stringField "inputType" values, ← optionalStringField "data" values⟩

private def decodeControlObservation (value : Value) : Except String Forms.ControlObservation := do
  let values ← fields value
  return ⟨← stringField "identity" values,
    ← decodeObservation (← valueField "observation" values)⟩

private def decodeSubmitter (value : Value) : Except String (Option Forms.Submitter) := do
  match value with
  | .null => return none
  | value =>
      let values ← fields value
      return some ⟨← stringField "identity" values, ← stringField "name" values,
        ← stringField "value" values, ← stringField "action" values,
        ← stringField "method" values, ← stringField "enctype" values,
        ← stringField "target" values, ← boolField "noValidate" values⟩

private def decodeControls (value : Value) : Except String (List Forms.ControlObservation) := do
  let .array values := value | throw "Form controls must be an array"
  values.mapM decodeControlObservation

private def decodeForm (value : Value) : Except String Forms.FormInput := do
  let values ← fields value
  let controls ← decodeControls (← valueField "controls" values)
  match ← stringField "kind" values with
  | "reset" => return .reset controls
  | "hydrateAdopt" => return .hydrateAdopt controls
  | "submit" => return .submit ⟨controls, ← decodeSubmitter (← valueField "submitter" values)⟩
  | _ => throw "Unknown form input kind"

private def decodeImmediateOutcome (value : Value) : Except String ImmediateOutcome := do
  let values ← fields value
  if ← boolField "ok" values then
    return .success (← stringField "value" values)
  return .failure (← stringField "error" values) (← stringField "message" values)

def decodeBindingInput (text : String) : Except String BindingInput := do
  let limits : Codec.Limits := {
    maxDepth := 32
    maxCollection := 65536
    maxNodes := 262144
    maxStringBytes := 1048576
    maxBytes := 16777216
  }
  let value ← (Codec.parse text limits).mapError textError
  let values ← fields value
  let binding ← stringField "binding" values
  let payload ← valueField "payload" values
  match ← stringField "kind" values with
  | "event" => return .event binding (← decodeEvent payload)
  | "immediate" => do
      let immediate ← fields payload
      return .immediate binding (← natField "rule" immediate)
        (← decodeEvent (← valueField "event" immediate))
        (← decodeImmediateOutcome (← valueField "outcome" immediate))
  | "control" => return .control binding (← decodeObservation payload)
  | "form" => return .form binding (← decodeForm payload)
  | "foreign" => return .foreign binding payload
  | _ => throw "Unknown binding input kind"

private def ownMessages (path : String) (view : Html Msg) (input : BindingInput) : List Msg :=
  match view, input with
  | .element _ _ _ events _, .event address payload =>
      events.mapIdx (fun index binding =>
        if bindingEventAddress path index == address then (Browser.eventMessages binding payload).toList else []) |>.flatten
  | .element _ _ _ events _, .immediate address rule payload outcome =>
      events.mapIdx (fun index binding =>
        if bindingEventAddress path index != address then [] else
          match Browser.eventImmediateAt binding payload rule with
          | .error _ => []
          | .ok request => match outcome with
            | .success value => (request.success value).toList
            | .failure kind message => (request.failure kind message).toList) |>.flatten
  | .control binding _, .control address payload =>
      if bindingControlAddress path == address then (binding.handle (.observe payload)).toList else []
  | .form binding _, .form address payload =>
      if bindingFormAddress path == address then (binding.handle payload).toList else []
  | .foreign _ binding, .foreign address payload =>
      if bindingForeignAddress path != address then [] else
        match binding.handle with
        | none => []
        | some handle => match (handle payload).toOption with
          | some message => message.toList
          | none => []
  | _, _ => []

def BindingInput.address : BindingInput → String
  | .event address _ | .immediate address _ _ _ | .control address _ | .form address _ |
      .foreign address _ => address

private def addressWithin (path address : String) : Bool :=
  address == path || address.startsWith (path ++ "/") || address.startsWith (path ++ ":")

private def bindingMessages (path : String) (view : Html Msg) (input : BindingInput) : List Msg :=
  let own := ownMessages path view input
  if !own.isEmpty then own
  else if !addressWithin path input.address then []
  else match view with
    | .element _ _ _ _ children | .fragment children =>
        children.attach.mapIdx
          (fun index child => bindingMessages (bindingChildPath path index) child.val input) |>.flatten
    | .conditional _ condition whenTrue whenFalse =>
        bindingMessages (bindingChildPath path 0) (if condition then whenTrue else whenFalse) input
    | .keyed _ children =>
        children.attach.mapIdx
          (fun index child => bindingMessages (bindingChildPath path index) child.val.2 input) |>.flatten
    | .component _ content | .located _ content | .control _ content | .form _ content =>
        bindingMessages (bindingChildPath path 0) content input
    | .text _ | .foreign _ _ | .raw _ => []
termination_by sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | split <;> decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem child.property
      rcases child with ⟨child, hmem⟩
      cases child <;> simp_all [Prod.mk.sizeOf_spec] <;> omega

def dispatchBindingInput (view : Html Msg) (input : BindingInput) : List Msg :=
  bindingMessages "root" view input

def dispatchBinding (view : Html Msg) (text : String) : Except String (List Msg) := do
  return dispatchBindingInput view (← decodeBindingInput text)

inductive BindingHandler (Msg : Type) where
  | event (address : String) (binding : Html.EventBinding Msg)
  | control (address : String) (binding : Html.ControlBinding Msg)
  | form (address : String) (binding : Html.FormBinding Msg)
  | foreign (address : String) (handle : Codec.Value → Except Codec.Error (Option Msg))

private def BindingHandler.messages (handler : BindingHandler Msg)
    (input : BindingInput) : Except String (List Msg) :=
  match handler, input with
  | .event expected binding, .event actual payload =>
      pure <| if expected == actual then (Browser.eventMessages binding payload).toList else []
  | .event expected binding, .immediate actual rule payload outcome => do
      if expected != actual then return []
      let request ← Browser.eventImmediateAt binding payload rule
      return match outcome with
        | .success value => (request.success value).toList
        | .failure kind message => (request.failure kind message).toList
  | .control expected binding, .control actual payload =>
      pure <| if expected == actual then (binding.handle (.observe payload)).toList else []
  | .form expected binding, .form actual payload =>
      pure <| if expected == actual then (binding.handle payload).toList else []
  | .foreign expected handle, .foreign actual payload => do
      if expected != actual then return []
      return (← handle payload |>.mapError textError).toList
  | _, _ => pure []

private def bindingHandlers (path : String) (view : Html Msg) : List (BindingHandler Msg) :=
  match view with
  | .element _ _ _ events children =>
      events.mapIdx (fun index binding =>
        BindingHandler.event (bindingEventAddress path index) binding) ++
      (children.attach.mapIdx
        (fun index child => bindingHandlers (bindingChildPath path index) child.val)).flatten
  | .fragment children =>
      (children.attach.mapIdx
        (fun index child => bindingHandlers (bindingChildPath path index) child.val)).flatten
  | .conditional _ condition whenTrue whenFalse =>
      bindingHandlers (bindingChildPath path 0) (if condition then whenTrue else whenFalse)
  | .keyed _ children =>
      (children.attach.mapIdx
        (fun index child => bindingHandlers (bindingChildPath path index) child.val.2)).flatten
  | .component _ content | .located _ content =>
      bindingHandlers (bindingChildPath path 0) content
  | .control binding content =>
      BindingHandler.control (bindingControlAddress path) binding ::
        bindingHandlers (bindingChildPath path 0) content
  | .form binding content =>
      BindingHandler.form (bindingFormAddress path) binding ::
        bindingHandlers (bindingChildPath path 0) content
  | .foreign _ binding =>
      binding.handle.map (BindingHandler.foreign (bindingForeignAddress path)) |>.toList
  | .text _ | .raw _ => []
termination_by sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | split <;> decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem child.property
      rcases child with ⟨child, hmem⟩
      cases child <;> simp_all [Prod.mk.sizeOf_spec] <;> omega

def compileBindingHandlers (view : Html Msg) : List (BindingHandler Msg) :=
  bindingHandlers "root" view

def dispatchBindingHandlers (handlers : List (BindingHandler Msg))
    (text : String) : Except String (List Msg) := do
  let input ← decodeBindingInput text
  return (← handlers.mapM (·.messages input)).flatten

theorem dispatchBindingInput_singleButton
    (binding : Html.EventBinding Msg) (children : List (Html Msg)) (input : Browser.EventInput)
    (message : Msg) (handled : Browser.eventMessages binding input = #[message]) :
    dispatchBindingInput
      (Html.element ⟨.html, "button"⟩ [] [] [binding] children)
      (.event (bindingEventAddress "root" 0) input) =
        [message] := by
  simp [dispatchBindingInput, bindingMessages, ownMessages, handled]

end Web.Wasm
