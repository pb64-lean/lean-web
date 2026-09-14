import Browser.Application.Model
import Wasm.Component

namespace Web.Wasm.Application

inductive Execution where
  | main
  | worker
  deriving BEq, DecidableEq, Repr

structure RuntimeInfo where
  leanVersion : String
  target : String
  wordBits : Nat
  memoryBytes : Nat
  threads : Bool
  moduleCount : Nat
  revision : String
  execution : Execution
  deriving BEq, Repr

structure Environment extends Web.Browser.Application.Environment where
  runtime : Option RuntimeInfo := none

inductive RouteSegment where
  | literal (value : String)
  | parameter
  deriving BEq, Repr

structure RoutePattern where
  segments : Array RouteSegment
  allowRemainder : Bool := false
  deriving BEq, Repr

inductive RoutePolicy where
  | any
  | patterns (values : Array RoutePattern)
  deriving BEq, Repr

private def pathSegments (target : String) : Option (Array String) :=
  let path := (target.splitOn "?").head?.getD ""
  if !path.startsWith "/" then none
  else if path == "/" then some #[]
  else
    let segments := (String.ofList (path.toList.drop 1)).splitOn "/" |>.toArray
    if segments.any String.isEmpty then none else some segments

def RoutePattern.matches (pattern : RoutePattern) (target : String) : Bool :=
  match pathSegments target with
  | none => false
  | some actual =>
      (pattern.allowRemainder || actual.size == pattern.segments.size) &&
      pattern.segments.size ≤ actual.size &&
      (pattern.segments.zip actual |>.all fun (expected, received) => match expected with
        | .literal value => value == received
        | .parameter => !received.isEmpty)

def RoutePolicy.accepts (policy : RoutePolicy) (target : String) : Bool :=
  match policy with
  | .any => true
  | .patterns values => values.any (·.matches target)

private def RouteSegment.valid : RouteSegment → Bool
  | .parameter => true
  | .literal value =>
      !value.isEmpty && !value.contains '/' && !value.contains '?' && !value.contains '#'

def RoutePolicy.validate : RoutePolicy → Except String Unit
  | .any => pure ()
  | .patterns values => do
      for pattern in values do
        unless pattern.segments.all RouteSegment.valid do
          throw "Route pattern literals must be nonempty path segments"

inductive ClientCommand where
  | focus (selector : String)
  | navigate (path : String)
  | store (key value : String)
  deriving BEq, Repr

inductive Message (effects : EffectSig) (Msg : Type) where
  | component (value : Runtime.Message effects Environment Msg)
  | keyboard (value : Web.Browser.Application.Keyboard)
  | restore (key : String) (value : Option String)

structure Settings (effects : EffectSig) (Props Model Msg Output : Type) where
  component : Component effects Props Model Msg Output (Html Msg)
  interpreter : EffectInterpreter effects
  application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output
  routes : RoutePolicy
  props : Environment → Props := fun environment => application.props {
    path := environment.path
    year := environment.year
    month := environment.month
    day := environment.day
  }
  maxPendingEffects : Nat := 1024
  maxSubscriptions : Nat := 4096
  maxRetainedBindings : Nat := 16384
  maxOutputsPerFrame : Nat := 1024
  maxImmediateMessages : Nat := 1024
  maxApplicationMessages : Nat := 1024
  maxRetainedViews : Nat := 1025
  maxInputChars : Nat := 16 * 1024 * 1024
  maxFrameChars : Nat := 16 * 1024 * 1024

/-- Browser limits derived at build time from the application settings. -/
def configuration (settings : Settings effects Props Model Msg Output) : Except String String := do
  if settings.maxRetainedViews < 2 then
    throw "Browser applications require at least two retained views"
  if settings.maxInputChars == 0 || settings.maxFrameChars == 0 then
    throw "Browser application input and frame limits must be positive"
  let inputBytes := 4 * settings.maxInputChars
  let outputBytes := 4 * settings.maxFrameChars
  if inputBytes > 4294967295 || outputBytes > 4294967295 then
    throw "Browser application byte limits must fit wasm32"
  let queued := settings.maxRetainedViews - 1
  -- Lean counts Unicode scalars, JavaScript counts UTF-16 units, and workers encode JSON in UTF-8.
  let values : List (String × Nat) := [
    ("maxInputBytes", inputBytes),
    ("maxOutputBytes", outputBytes),
    ("maxMessageBytes", 8 * max settings.maxInputChars settings.maxFrameChars + 65536),
    ("maxJsonChars", 2 * settings.maxFrameChars),
    ("maxSubscriptions", max 1 settings.maxSubscriptions),
    ("maxEffects", max 1 settings.maxPendingEffects),
    ("maxOutputs", max 1 settings.maxOutputsPerFrame),
    ("maxQueuedCommands", queued),
    ("maxWaitingCompletions", max 1 (settings.maxPendingEffects + queued))
  ]
  if values.any (fun (_, value) => value > 9007199254740991) then
    throw "Browser application limits must be safe JavaScript integers"
  return "{\"host\":" ++ LeanWasm.Wire.jsonString settings.application.host ++ "," ++
    String.intercalate "," (values.map fun (name, value) =>
      LeanWasm.Wire.jsonString name ++ ":" ++ toString value) ++ "}"

private def boolText (value : Bool) : String := if value then "true" else "false"

private def optionBoolText : Option Bool → String
  | none => "null"
  | some value => boolText value

private def executionText : Execution → String
  | .main => "main"
  | .worker => "worker"

private def runtimeInfoText (value : RuntimeInfo) : String :=
  "{\"leanVersion\":" ++ LeanWasm.Wire.jsonString value.leanVersion ++
    ",\"target\":" ++ LeanWasm.Wire.jsonString value.target ++
    ",\"wordBits\":" ++ toString value.wordBits ++
    ",\"memoryBytes\":" ++ toString value.memoryBytes ++
    ",\"threads\":" ++ boolText value.threads ++
    ",\"moduleCount\":" ++ toString value.moduleCount ++
    ",\"revision\":" ++ LeanWasm.Wire.jsonString value.revision ++
    ",\"execution\":" ++ LeanWasm.Wire.jsonString (executionText value.execution) ++ "}"

private abbrev Members := Array (String × LeanWasm.Json.Value)

private def object (value : LeanWasm.Json.Value) (label : String) : Except String Members :=
  match value with
  | .object fields => pure fields
  | _ => throw s!"{label} must be an object"

private def field (fields : Members) (label name : String) : Except String LeanWasm.Json.Value :=
  match fields.filter (fun field => field.1 == name) with
  | #[(_, value)] => pure value
  | #[] => throw s!"{label} requires field {name}"
  | _ => throw s!"{label} field {name} occurs more than once"

private def stringField (fields : Members) (label name : String) : Except String String := do
  let .string value ← field fields label name
    | throw s!"{label} field {name} must be text"
  pure value

private def naturalField (fields : Members) (label name : String) : Except String Nat := do
  let .number value ← field fields label name
    | throw s!"{label} field {name} must be numeric"
  let some value := value.toNat?
    | throw s!"{label} field {name} must be a natural number"
  pure value

private def booleanField (fields : Members) (label name : String) : Except String Bool := do
  let .bool value ← field fields label name
    | throw s!"{label} field {name} must be boolean"
  pure value

private def runtimeInfo (value : LeanWasm.Json.Value) : Except String RuntimeInfo := do
  let label := "The Wasm runtime information"
  let fields ← object value label
  let execution ← match ← stringField fields label "execution" with
    | "main" => pure .main
    | "worker" => pure .worker
    | value => throw s!"{label} has unsupported execution mode {value}"
  return {
    leanVersion := ← stringField fields label "leanVersion"
    target := ← stringField fields label "target"
    wordBits := ← naturalField fields label "wordBits"
    memoryBytes := ← naturalField fields label "memoryBytes"
    threads := ← booleanField fields label "threads"
    moduleCount := ← naturalField fields label "moduleCount"
    revision := ← stringField fields label "revision"
    execution
  }

private def environmentCodec : LeanWasm.Application.Codec Environment where
  encode value :=
    "{\"path\":" ++ LeanWasm.Wire.jsonString value.path ++
      ",\"year\":" ++ toString value.year ++
      ",\"month\":" ++ toString value.month ++
      ",\"day\":" ++ toString value.day ++
      ",\"runtime\":" ++ (value.runtime.map runtimeInfoText).getD "null" ++ "}"
  decode source := do
    let fields ← object (← LeanWasm.Json.Parser.parse source) "The browser environment"
    let runtime ← match fields.find? (fun field => field.1 == "runtime") with
      | none | some (_, .null) => pure none
      | some (_, value) => some <$> runtimeInfo value
    return {
      path := ← stringField fields "The browser environment" "path"
      year := ← naturalField fields "The browser environment" "year"
      month := ← naturalField fields "The browser environment" "month"
      day := ← naturalField fields "The browser environment" "day"
      runtime
    }

private def keyboardRule (value : Web.Browser.Application.KeyboardRule Msg) : String :=
  let pattern := value.pattern
  "{\"keys\":[" ++ String.intercalate "," (pattern.keys.toList.map LeanWasm.Wire.jsonString) ++ "]" ++
    ",\"control\":" ++ optionBoolText pattern.control ++
    ",\"metaKey\":" ++ optionBoolText pattern.metaKey ++
    ",\"alt\":" ++ optionBoolText pattern.alt ++
    ",\"shift\":" ++ optionBoolText pattern.shift ++
    ",\"editing\":" ++ optionBoolText pattern.editing ++
    ",\"composing\":" ++ optionBoolText pattern.composing ++
    ",\"repeated\":" ++ optionBoolText pattern.repeated ++
    ",\"preventDefault\":" ++ boolText value.result.preventDefault ++
    ",\"stopPropagation\":" ++ boolText value.result.stopPropagation ++ "}"

private def routeSegment : RouteSegment → String
  | .literal value =>
      "{\"kind\":\"literal\",\"value\":" ++ LeanWasm.Wire.jsonString value ++ "}"
  | .parameter => "{\"kind\":\"parameter\"}"

private def routePattern (value : RoutePattern) : String :=
  "{\"segments\":[" ++ String.intercalate "," (value.segments.toList.map routeSegment) ++
    "],\"allowRemainder\":" ++ boolText value.allowRemainder ++ "}"

private def routePolicy : RoutePolicy → String
  | .any => "{\"kind\":\"any\"}"
  | .patterns values =>
      "{\"kind\":\"patterns\",\"patterns\":[" ++
        String.intercalate "," (values.toList.map routePattern) ++ "]}"

private def keyboard (value : LeanWasm.Json.Value) : Except String Web.Browser.Application.Keyboard := do
  let fields ← object value "A keyboard message value"
  return ⟨← stringField fields "A keyboard message" "key",
    ← booleanField fields "A keyboard message" "control",
    ← booleanField fields "A keyboard message" "metaKey",
    ← booleanField fields "A keyboard message" "alt",
    ← booleanField fields "A keyboard message" "shift",
    ← booleanField fields "A keyboard message" "editing",
    ← booleanField fields "A keyboard message" "composing",
    ← booleanField fields "A keyboard message" "repeated"⟩

private def messageCodec (base : LeanWasm.Application.Codec
    (Runtime.Message effects Environment Msg)) : LeanWasm.Application.Codec (Message effects Msg) where
  encode
    | .component value => base.encode value
    | .keyboard _ | .restore _ _ => "null"
  decode source := do
    let fields ← object (← LeanWasm.Json.Parser.parse source) "A browser application message"
    match fields.find? (fun field => field.1 == "kind") with
    | some (_, .string "keyboard") =>
        return .keyboard (← keyboard (← field fields "A keyboard message" "value"))
    | some (_, .string "restore") =>
        let key ← stringField fields "A preference restore message" "key"
        match ← field fields "A preference restore message" "value" with
        | .null => return .restore key none
        | .string value => return .restore key (some value)
        | _ => throw "A preference restore value must be text or null"
    | _ => return .component (← base.decode source)

private def clientCommandCodec : LeanWasm.Application.Codec ClientCommand where
  encode
    | .focus selector =>
        "{\"kind\":\"focus\",\"selector\":" ++ LeanWasm.Wire.jsonString selector ++ "}"
    | .navigate path =>
        "{\"kind\":\"navigate\",\"path\":" ++ LeanWasm.Wire.jsonString path ++ "}"
    | .store key value =>
        "{\"kind\":\"store\",\"key\":" ++ LeanWasm.Wire.jsonString key ++
          ",\"value\":" ++ LeanWasm.Wire.jsonString value ++ "}"
  decode _ := throw "Client commands only travel from Lean to the browser"

private def clientCommand : Web.Browser.Application.Command Msg → Option ClientCommand
  | .send _ => none
  | .focus selector => some (.focus selector)
  | .navigate path => some (.navigate path)
  | .store key value => some (.store key value)

private def mapEffect (value : LeanWasm.Application.Effect
    (Runtime.Message effects Environment Msg)) : LeanWasm.Application.Effect (Message effects Msg) := {
  key := value.key
  call := value.call
  resume := fun completion => return .component (← value.resume completion)
}

private def mapSubscription (value : LeanWasm.Application.Subscription
    (Runtime.Message effects Environment Msg)) : LeanWasm.Application.Subscription (Message effects Msg) := {
  key := value.key
  selector := value.selector
  eventType := value.eventType
  options := value.options
  decode := fun source => return .component (← value.decode source)
}

private abbrev RuntimeState effects Props Model Msg :=
  Runtime.State effects Environment Props Model Msg

private structure Pending (effects : EffectSig) (Props Model Msg Output : Type) where
  state : RuntimeState effects Props Model Msg
  effects : Array (LeanWasm.Application.Effect (Message effects Msg)) := #[]
  cancellations : Array String := #[]
  commands : List (Web.Browser.Application.Command Msg) := []
  client : Array ClientCommand := #[]

private def addTransition
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (pending : Pending effects Props Model Msg Output)
    (transition : LeanWasm.Application.Transition (RuntimeState effects Props Model Msg)
      (Runtime.Message effects Environment Msg) Output) : Pending effects Props Model Msg Output := {
  state := transition.model
  effects := pending.effects ++ transition.effects.map mapEffect
  cancellations := pending.cancellations ++ transition.cancelEffects
  commands := pending.commands ++ transition.outputs.toList.flatMap
    (application.output transition.model.component · |>.toList)
  client := pending.client
}

private partial def finish
    (base : LeanWasm.Application.Description (RuntimeState effects Props Model Msg) Environment
      (Runtime.Message effects Environment Msg) String Output)
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (fuel : Nat) (pending : Pending effects Props Model Msg Output) : Except String
      (LeanWasm.Application.Transition (RuntimeState effects Props Model Msg)
        (Message effects Msg) ClientCommand) := do
  match pending.commands with
  | [] => return {
      model := pending.state
      effects := pending.effects
      cancelEffects := pending.cancellations
      outputs := pending.client
    }
  | command :: rest =>
      match command with
      | .send message =>
          if fuel == 0 then throw "Browser application message limit exceeded"
          let next ← base.update pending.state (.application message)
          finish base application (fuel - 1)
            (addTransition application { pending with commands := rest } next)
      | command =>
          let some value := clientCommand command | throw "Unknown browser client command"
          finish base application fuel { pending with commands := rest, client := pending.client.push value }

private def promote
    (base : LeanWasm.Application.Description (RuntimeState effects Props Model Msg) Environment
      (Runtime.Message effects Environment Msg) String Output)
    (settings : Settings effects Props Model Msg Output)
    (transition : LeanWasm.Application.Transition (RuntimeState effects Props Model Msg)
      (Runtime.Message effects Environment Msg) Output) : Except String
      (LeanWasm.Application.Transition (RuntimeState effects Props Model Msg)
        (Message effects Msg) ClientCommand) :=
  finish base settings.application settings.maxApplicationMessages
    (addTransition settings.application { state := transition.model } transition)

private def dialog (value : Web.Browser.Application.Dialog) : String :=
  "{\"key\":" ++ LeanWasm.Wire.jsonString value.key ++
    ",\"selector\":" ++ LeanWasm.Wire.jsonString value.selector ++
    ",\"initialFocus\":" ++ LeanWasm.Wire.jsonString value.initialFocus ++
    ",\"fallbackFocus\":" ++ LeanWasm.Wire.jsonString value.fallbackFocus ++ "}"

private def encodeView
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (routes : RoutePolicy) (maxRetainedViews : Nat) (html : String)
    (state : RuntimeState effects Props Model Msg) : String :=
  let presentation := application.presentation state.component
  "{\"html\":" ++ html ++
    ",\"bindingGeneration\":" ++ LeanWasm.Wire.jsonString (toString state.bindingGeneration) ++
    ",\"maxRetainedViews\":" ++ LeanWasm.Wire.jsonString (toString maxRetainedViews) ++
    ",\"host\":" ++ LeanWasm.Wire.jsonString application.host ++
    ",\"title\":" ++ LeanWasm.Wire.jsonString presentation.title ++
    ",\"dialogs\":[" ++ String.intercalate "," (presentation.dialogs.toList.map dialog) ++ "]" ++
    ",\"routeFocus\":" ++ LeanWasm.Wire.jsonString application.routeFocus ++
    ",\"routes\":" ++ routePolicy routes ++
    ",\"keyboardRules\":[" ++ String.intercalate ","
      ((application.keyboardRules state.component).toList.map keyboardRule) ++ "]" ++
    ",\"preferenceKeys\":[" ++ String.intercalate ","
      (application.preferenceKeys.toList.map LeanWasm.Wire.jsonString) ++ "]" ++
    ",\"modalBackground\":" ++ LeanWasm.Wire.jsonString application.modalBackground ++
    ",\"modalBodyClass\":" ++ LeanWasm.Wire.jsonString application.modalBodyClass ++ "}"

def description (settings : Settings effects Props Model Msg Output) :
    LeanWasm.Application.Description (RuntimeState effects Props Model Msg) Environment
      (Message effects Msg) String ClientCommand :=
  let runtimeSettings : Runtime.Settings effects Environment Props Model Msg Output := {
    component := settings.component
    interpreter := settings.interpreter
    input := settings.props
    initCodec := environmentCodec
    outputCodec := { encode := fun _ => "null", decode := fun _ => throw "unavailable" }
    maxPendingEffects := settings.maxPendingEffects
    maxSubscriptions := settings.maxSubscriptions
    maxRetainedBindings := settings.maxRetainedBindings
    maxOutputsPerFrame := settings.maxOutputsPerFrame
    maxImmediateMessages := settings.maxImmediateMessages
    maxRetainedViews := settings.maxRetainedViews
    maxInputChars := settings.maxInputChars
    maxFrameChars := settings.maxFrameChars
  }
  let base := Runtime.transitionDescription runtimeSettings
  {
    initCodec := environmentCodec
    messageCodec := messageCodec base.messageCodec
    viewCodec := LeanWasm.Application.Codec.rawJson
    outputCodec := clientCommandCodec
    init := fun input => do
      let transition ← base.init input >>= promote base settings
      Runtime.retainPresentedView runtimeSettings transition
    update := fun state message => match message with
      | .component message => do
          let transition ← base.update state message >>= promote base settings
          Runtime.retainPresentedView runtimeSettings transition
      | .restore key value =>
          let commands := (settings.application.restorePreference key value).toList.map
            Web.Browser.Application.Command.send
          finish base settings.application settings.maxApplicationMessages { state, commands } >>=
            Runtime.retainPresentedView runtimeSettings
      | .keyboard input =>
          let result := Web.Browser.Application.onKeyboard settings.application state.component input
          finish base settings.application settings.maxApplicationMessages
            { state, commands := result.commands.toList } >>=
              Runtime.retainPresentedView runtimeSettings
    view := fun state => do
      settings.routes.validate
      return encodeView settings.application settings.routes settings.maxRetainedViews
        (← base.view state) state
    subscriptions := fun state => (base.subscriptions state).map mapSubscription
    maxPendingEffects := settings.maxPendingEffects
    maxSubscriptions := settings.maxSubscriptions
    maxRetainedBindings := settings.maxRetainedBindings
    maxOutputsPerFrame := settings.maxOutputsPerFrame
    maxInputChars := settings.maxInputChars
    maxFrameChars := settings.maxFrameChars
  }

def create (settings : Settings effects Props Model Msg Output) : IO
    (LeanWasm.Application.Runtime (RuntimeState effects Props Model Msg) Environment
      (Message effects Msg) String ClientCommand) :=
  LeanWasm.Application.Runtime.create (description settings)

end Web.Wasm.Application
