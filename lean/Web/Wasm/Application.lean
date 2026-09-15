import Browser.Application.Model
import Route.Schema
import Wasm.Component

namespace Web.Wasm.Application

inductive Execution where
  | main
  | worker
  deriving BEq, DecidableEq, Repr

inductive Activation where
  | eager | visible | idle | manual
  deriving BEq, Repr

inductive Mount where
  | document
  | islands (activation : Activation := .eager)
  deriving BEq, Repr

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
  bootstrap : Option String := none
  hostId : String := ""

abbrev RouteSegment := Web.Route.PolicySegment
abbrev RoutePattern := Web.Route.PolicyPattern
abbrev RoutePolicy := Web.Route.Policy

inductive ClientCommand where
  | focus (selector : String)
  | navigate (path : String)
  | store (key value : String)
  deriving BEq, Repr

inductive ProgramMessage (effects : EffectSig) (Scope Msg : Type) where
  | component (value : Runtime.ProgramMessage effects Scope Environment Msg)
  | keyboard (generation : Nat) (value : Web.Browser.Application.Keyboard)
  | restore (key : String) (value : Option String)

abbrev Message (effects : EffectSig) (Msg : Type) := ProgramMessage effects Unit Msg

structure Settings (effects : EffectSig) (Props Model Msg Output : Type) where
  mount : Mount := .document
  component : Component effects Props Model Msg Output (Html Msg)
  interpreter : EffectInterpreter effects
  application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output
  props : Environment → Props := fun environment => application.props {
    path := environment.path
    year := environment.year
    month := environment.month
    day := environment.day
  }
  resolveProps : Environment → Except String Props := fun environment => .ok (props environment)
  recover : Props → Model → String → Except String (Step effects Model Msg Output) :=
    fun _ _ message => .error message
  initial : Environment → Props → Except String (ComponentState Props Model) := fun environment props =>
    if environment.bootstrap.isSome then .error "The application does not accept a server snapshot"
    else .ok (component.initialState props)
  maxPendingEffects : Nat := 1024
  maxResourceScopes : Nat := 4096
  maxSubscriptions : Nat := 4096
  maxRetainedBindings : Nat := 16384
  maxOutputsPerFrame : Nat := 1024
  maxImmediateMessages : Nat := 1024
  maxApplicationMessages : Nat := 1024
  maxRetainedViews : Nat := 1025
  maxCapturedBindings : Nat := 1024
  maxInputChars : Nat := 16 * 1024 * 1024
  maxFrameChars : Nat := 16 * 1024 * 1024

def Settings.withRouter (settings : Settings effects Props Model Msg Output)
    (router : Web.Route.Router Route) (props : Environment → Route → Props) :
    Settings effects Props Model Msg Output := {
  settings with
  application := { settings.application with routes := .schema router.schema }
  resolveProps := fun environment => do
    let some route ← (router.parse environment.path).mapError reprStr
      | throw s!"Unsupported application route {environment.path}"
    return props environment route
}

structure ProgramSettings (effects : EffectSig)
    (Scope State Props Snapshot Msg RuntimeMsg Output : Type) where
  mount : Mount := .document
  runtime : Runtime.ProgramSettings effects Scope Environment State Snapshot RuntimeMsg Output
  application : Web.Browser.Application.Description Props Snapshot Msg Output
  snapshot : State → Except String Snapshot
  message : Snapshot → Msg → RuntimeMsg
  maxApplicationMessages : Nat := 1024

def ProgramSettings.toProgram
    (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output) := settings

/-- Browser limits derived at build time from the application settings. -/
def programConfiguration (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output) : Except String String := do
  if settings.runtime.maxRetainedViews < 2 then
    throw "Browser applications require at least two retained views"
  if settings.runtime.maxInputChars == 0 || settings.runtime.maxFrameChars == 0 then
    throw "Browser application input and frame limits must be positive"
  let activation := match settings.mount with
    | .document => "null"
    | .islands activation => LeanWasm.Wire.jsonString <| match activation with
      | .eager => "eager" | .visible => "visible" | .idle => "idle" | .manual => "manual"
  let inputBytes := 4 * settings.runtime.maxInputChars
  let outputBytes := 4 * settings.runtime.maxFrameChars
  if inputBytes > 4294967295 || outputBytes > 4294967295 then
    throw "Browser application byte limits must fit wasm32"
  let queued := settings.runtime.maxRetainedViews - 1
  -- Lean counts Unicode scalars, JavaScript counts UTF-16 units, and workers encode JSON in UTF-8.
  let values : List (String × Nat) := [
    ("maxInputBytes", inputBytes),
    ("maxOutputBytes", outputBytes),
    ("maxMessageBytes", 8 * max settings.runtime.maxInputChars settings.runtime.maxFrameChars + 65536),
    ("maxJsonChars", 2 * settings.runtime.maxFrameChars),
    ("maxSubscriptions", max 1 settings.runtime.maxSubscriptions),
    ("maxEffects", max 1 settings.runtime.maxPendingEffects),
    ("maxResourceScopes", max 1 settings.runtime.maxResourceScopes),
    ("maxOutputs", max 1 settings.runtime.maxOutputsPerFrame),
    ("maxQueuedCommands", queued),
    ("maxCapturedBindings", settings.runtime.maxCapturedBindings),
    ("maxWaitingCompletions", max 1 (settings.runtime.maxPendingEffects + queued))
  ]
  if values.any (fun (_, value) => value > 9007199254740991) then
    throw "Browser application limits must be safe JavaScript integers"
  return "{\"islands\":" ++ activation ++ ",\"host\":" ++ LeanWasm.Wire.jsonString settings.application.host ++ "," ++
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

def environmentCodec : LeanWasm.Application.Codec Environment where
  encode value :=
    "{\"path\":" ++ LeanWasm.Wire.jsonString value.path ++
      ",\"year\":" ++ toString value.year ++
      ",\"month\":" ++ toString value.month ++
      ",\"day\":" ++ toString value.day ++
      ",\"runtime\":" ++ (value.runtime.map runtimeInfoText).getD "null" ++
      ",\"bootstrap\":" ++ (value.bootstrap.map LeanWasm.Wire.jsonString).getD "null" ++
      ",\"hostId\":" ++ LeanWasm.Wire.jsonString value.hostId ++ "}"
  decode source := do
    let fields ← object (← LeanWasm.Json.Parser.parse source) "The browser environment"
    let runtime ← match fields.find? (fun field => field.1 == "runtime") with
      | none | some (_, .null) => pure none
      | some (_, value) => some <$> runtimeInfo value
    let bootstrap ← if fields.any (fun field => field.1 == "bootstrap") then
      match ← field fields "The browser environment" "bootstrap" with
      | .null => pure none
      | .string value => pure (some value)
      | _ => throw "The browser bootstrap must be text or null"
    else pure none
    return {
      path := ← stringField fields "The browser environment" "path"
      year := ← naturalField fields "The browser environment" "year"
      month := ← naturalField fields "The browser environment" "month"
      day := ← naturalField fields "The browser environment" "day"
      runtime
      bootstrap
      hostId := match fields.find? (fun field => field.1 == "hostId") with
        | some (_, .string value) => value | _ => ""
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

private def routeDomain : Web.Route.Domain → String
  | .text => "text" | .nat => "nat" | .bool => "bool"

private def schemaText (schema : Web.Route.Schema) : String :=
  let piece : Web.Route.Piece → String
    | .literal value => "{\"kind\":\"literal\",\"value\":" ++ LeanWasm.Wire.jsonString value ++ "}"
    | .capture domain => "{\"kind\":\"capture\",\"domain\":\"" ++ routeDomain domain ++ "\"}"
  let queryField := fun (field : Web.Route.QueryField) =>
    let multiplicity := match field.multiplicity with
      | .required => "required" | .optional => "optional" | .many => "many"
    "{\"name\":" ++ LeanWasm.Wire.jsonString field.name ++ ",\"domain\":\"" ++
      routeDomain field.domain ++ "\",\"multiplicity\":\"" ++ multiplicity ++ "\"}"
  let entries := schema.cases.map fun entry =>
    "{\"pieces\":[" ++ String.intercalate "," (entry.pieces.map piece) ++
    "],\"query\":[" ++ String.intercalate "," (entry.query.map queryField) ++
    "],\"allowExtraQuery\":" ++ boolText entry.allowExtraQuery ++
    ",\"priority\":" ++ LeanWasm.Wire.jsonString (toString entry.priority) ++ "}"
  "{\"cases\":[" ++ String.intercalate "," entries ++ "],\"limits\":{\"bytes\":" ++
    LeanWasm.Wire.jsonString (toString schema.limits.bytes) ++ ",\"segments\":" ++
    LeanWasm.Wire.jsonString (toString schema.limits.segments) ++ ",\"queryPairs\":" ++
    LeanWasm.Wire.jsonString (toString schema.limits.queryPairs) ++ "}}"

private def routePolicy : RoutePolicy → String
  | .any => "{\"kind\":\"any\"}"
  | .patterns values =>
      "{\"kind\":\"patterns\",\"patterns\":[" ++
        String.intercalate "," (values.toList.map routePattern) ++ "]}"
  | .schema value => "{\"kind\":\"schema\",\"schema\":" ++ schemaText value ++ "}"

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

private def messageTextCodec (base : LeanWasm.Application.Codec
    (Runtime.ProgramMessage effects Scope Environment Msg)) : LeanWasm.Application.Codec (ProgramMessage effects Scope Msg) where
  encode
    | .component value => base.encode value
    | .keyboard _ _ | .restore _ _ => "null"
  decode source := do
    let fields ← object (← LeanWasm.Json.Parser.parse source) "A browser application message"
    match fields.find? (fun field => field.1 == "kind") with
    | some (_, .string "keyboard") =>
        let generation ← stringField fields "A keyboard message" "generation"
        let some generation := generation.toNat?
          | throw "A keyboard generation must be a natural decimal string"
        return .keyboard generation (← keyboard (← field fields "A keyboard message" "value"))
    | some (_, .string "restore") =>
        let key ← stringField fields "A preference restore message" "key"
        match ← field fields "A preference restore message" "value" with
        | .null => return .restore key none
        | .string value => return .restore key (some value)
        | _ => throw "A preference restore value must be text or null"
    | _ => return .component (← base.decode source)

private def messageCodec (base : LeanWasm.Application.Codec
    (Runtime.ProgramMessage effects Scope Environment Msg)) : LeanWasm.Application.Codec (ProgramMessage effects Scope Msg) :=
  let text := messageTextCodec base
  { text with
    encodeBinary := fun message => match message with
      | .component value => base.encodeBinary value
      | other => text.encodeBinary other
    decodeBinary := fun source attachments => do
      let fields ← object (← LeanWasm.Json.Parser.parse source) "A browser application message"
      match fields.find? (fun field => field.1 == "kind") with
      | some (_, .string "keyboard") | some (_, .string "restore") => text.decodeBinary source attachments
      | _ => return .component (← base.decodeBinary source attachments)
  }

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
    (Runtime.ProgramMessage effects Scope Environment Msg)) : LeanWasm.Application.Effect (ProgramMessage effects Scope Msg) := {
  key := value.key
  resourceScope := value.resourceScope
  call := value.call
  resume := fun completion => return .component (← value.resume completion)
}

private def mapSubscription (value : LeanWasm.Application.Subscription
    (Runtime.ProgramMessage effects Scope Environment Msg)) : LeanWasm.Application.Subscription (ProgramMessage effects Scope Msg) := {
  key := value.key
  resourceScope := value.resourceScope
  source := value.source
  decode := fun source => return .component (← value.decode source)
}

private abbrev RuntimeState effects Scope State Snapshot Msg :=
  Runtime.ProgramState effects Scope State Snapshot Msg

private structure Pending (effects : EffectSig) (Scope State Snapshot Msg : Type) where
  state : RuntimeState effects Scope State Snapshot Msg
  effects : Array (LeanWasm.Application.Effect (ProgramMessage effects Scope Msg)) := #[]
  cancellations : Array String := #[]
  commands : List (Web.Browser.Application.Command Msg) := []
  client : Array ClientCommand := #[]

private def mapCommand (f : α → β) :
    Web.Browser.Application.Command α → Web.Browser.Application.Command β
  | .send value => .send (f value)
  | .focus value => .focus value
  | .navigate value => .navigate value
  | .store key value => .store key value

private def addTransition
    (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output)
    (pending : Pending effects Scope State Snapshot RuntimeMsg)
    (transition : LeanWasm.Application.Transition (RuntimeState effects Scope State Snapshot RuntimeMsg)
      (Runtime.ProgramMessage effects Scope Environment RuntimeMsg) Output) : Except String
      (Pending effects Scope State Snapshot RuntimeMsg) := do
  let combined : LeanWasm.Application.Transition (RuntimeState effects Scope State Snapshot RuntimeMsg)
      (ProgramMessage effects Scope RuntimeMsg) Unit :=
    LeanWasm.Application.Transition.append
      { model := pending.state, effects := pending.effects, cancelEffects := pending.cancellations }
      { model := transition.model, effects := transition.effects.map mapEffect,
        cancelEffects := transition.cancelEffects }
  let snapshot ← settings.snapshot transition.model.value
  return {
    state := combined.model
    effects := combined.effects
    cancellations := combined.cancelEffects
    commands := pending.commands ++ transition.outputs.toList.flatMap fun output =>
      (settings.application.output snapshot output).toList.map (mapCommand (settings.message snapshot))
    client := pending.client
  }

private partial def finish
    (base : LeanWasm.Application.Description (RuntimeState effects Scope State Snapshot RuntimeMsg) Environment
      (Runtime.ProgramMessage effects Scope Environment RuntimeMsg) String Output)
    (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output)
    (fuel : Nat) (pending : Pending effects Scope State Snapshot RuntimeMsg) : Except String
      (LeanWasm.Application.Transition (RuntimeState effects Scope State Snapshot RuntimeMsg)
        (ProgramMessage effects Scope RuntimeMsg) ClientCommand) := do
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
          finish base settings (fuel - 1)
            (← addTransition settings { pending with commands := rest } next)
      | command =>
          let some value := clientCommand command | throw "Unknown browser client command"
          finish base settings fuel { pending with commands := rest, client := pending.client.push value }

private def promote
    (base : LeanWasm.Application.Description (RuntimeState effects Scope State Snapshot RuntimeMsg) Environment
      (Runtime.ProgramMessage effects Scope Environment RuntimeMsg) String Output)
    (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output)
    (transition : LeanWasm.Application.Transition (RuntimeState effects Scope State Snapshot RuntimeMsg)
      (Runtime.ProgramMessage effects Scope Environment RuntimeMsg) Output) : Except String
      (LeanWasm.Application.Transition (RuntimeState effects Scope State Snapshot RuntimeMsg)
        (ProgramMessage effects Scope RuntimeMsg) ClientCommand) := do
  finish base settings settings.maxApplicationMessages
    (← addTransition settings { state := transition.model } transition)

private def dialog (value : Web.Browser.Application.Dialog) : String :=
  "{\"key\":" ++ LeanWasm.Wire.jsonString value.key ++
    ",\"selector\":" ++ LeanWasm.Wire.jsonString value.selector ++
    ",\"initialFocus\":" ++ LeanWasm.Wire.jsonString value.initialFocus ++
    ",\"fallbackFocus\":" ++ LeanWasm.Wire.jsonString value.fallbackFocus ++ "}"

private def encodeView
    (application : Web.Browser.Application.Description Props Snapshot Msg Output)
    (routes : RoutePolicy) (maxRetainedViews generation : Nat) (html : String)
    (snapshot : Snapshot) : String :=
  let presentation := application.presentation snapshot
  "{\"html\":" ++ html ++
    ",\"bindingGeneration\":" ++ LeanWasm.Wire.jsonString (toString generation) ++
    ",\"maxRetainedViews\":" ++ LeanWasm.Wire.jsonString (toString maxRetainedViews) ++
    ",\"host\":" ++ LeanWasm.Wire.jsonString application.host ++
    ",\"title\":" ++ LeanWasm.Wire.jsonString presentation.title ++
    ",\"dialogs\":[" ++ String.intercalate "," (presentation.dialogs.toList.map dialog) ++ "]" ++
    ",\"routeFocus\":" ++ LeanWasm.Wire.jsonString application.routeFocus ++
    ",\"routes\":" ++ routePolicy routes ++
    ",\"keyboardRules\":[" ++ String.intercalate ","
      ((application.keyboardRules snapshot).toList.map keyboardRule) ++ "]" ++
    ",\"preferenceKeys\":[" ++ String.intercalate ","
      (application.preferenceKeys.toList.map LeanWasm.Wire.jsonString) ++ "]" ++
    ",\"modalBackground\":" ++ LeanWasm.Wire.jsonString application.modalBackground ++
    ",\"modalBodyClass\":" ++ LeanWasm.Wire.jsonString application.modalBodyClass ++ "}"

def programDescription
    (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output) :
    LeanWasm.Application.Description (RuntimeState effects Scope State Snapshot RuntimeMsg) Environment
      (ProgramMessage effects Scope RuntimeMsg) String ClientCommand :=
  let base := Runtime.programTransitionDescription settings.runtime
  let acceptRoute := fun (input : Environment) => do
    settings.application.routes.validate
    unless settings.application.routes.accepts input.path do
      throw s!"Unsupported application route {input.path}"
  {
    initCodec := environmentCodec
    messageCodec := messageCodec base.messageCodec
    viewCodec := LeanWasm.Application.Codec.rawJson
    outputCodec := clientCommandCodec
    init := fun input => do
      acceptRoute input
      let transition ← base.init input >>= promote base settings
      Runtime.retainProgramView settings.runtime transition
    update := fun state message => match message with
      | .component message => do
          if let .receive input := message then acceptRoute input
          let transition ← base.update state message >>= promote base settings
          Runtime.retainProgramView settings.runtime transition
      | .restore key value => do
          unless state.active do throw "The program has not been activated"
          let snapshot ← settings.snapshot state.value
          let commands := (settings.application.restorePreference key value).toList.map
            (Web.Browser.Application.Command.send ∘ settings.message snapshot)
          finish base settings settings.maxApplicationMessages { state, commands } >>=
            Runtime.retainProgramView settings.runtime
      | .keyboard generation input => do
          unless state.active do throw "The program has not been activated"
          let presented ← state.presented generation
          let result := Web.Browser.Application.onKeyboard settings.application presented.snapshot input
          let commands := result.commands.toList.map (mapCommand (settings.message presented.snapshot))
          finish base settings settings.maxApplicationMessages { state, commands } >>=
            Runtime.retainProgramView settings.runtime
    view := fun state => do
      settings.application.routes.validate
      return encodeView settings.application settings.application.routes settings.runtime.maxRetainedViews
        state.presentation.bindingGeneration (← base.view state) (← settings.snapshot state.value)
    control := fun state input => do
      if let .object fields := input then
        if fields.any (· == ("kind", .string "resync")) then
          let some value := state.presentation.currentValue | throw "A full browser view is unavailable"
          let source := encodeView settings.application settings.application.routes settings.runtime.maxRetainedViews
            state.presentation.bindingGeneration (← serializeViewValue value) (← settings.snapshot state.value)
          return (state, ← LeanWasm.Json.Parser.parse source)
      base.control state input
    query := base.query
    resourceScopes := base.resourceScopes
    maxResourceScopes := settings.runtime.maxResourceScopes
    subscriptions := fun state => (base.subscriptions state).map mapSubscription
    maxPendingEffects := settings.runtime.maxPendingEffects
    maxSubscriptions := settings.runtime.maxSubscriptions
    maxRetainedBindings := settings.runtime.maxRetainedBindings
    maxOutputsPerFrame := settings.runtime.maxOutputsPerFrame
    maxInputChars := settings.runtime.maxInputChars
    maxFrameChars := settings.runtime.maxFrameChars
  }

def programCreate
    (settings : ProgramSettings effects Scope State Props Snapshot Msg RuntimeMsg Output) :=
  LeanWasm.Application.Runtime.create (programDescription settings)

def Settings.toProgram (settings : Settings effects Props Model Msg Output) :
    ProgramSettings effects Unit (ComponentState Props Model) Props
      (ComponentState Props Model) Msg Msg Output where
  mount := settings.mount
  runtime := Runtime.programSettings {
    component := settings.component
    interpreter := settings.interpreter
    input := settings.props
    resolveInput := settings.resolveProps
    recover := settings.recover
    initial := settings.initial
    initCodec := environmentCodec
    outputCodec := { encode := fun _ => "null", decode := fun _ => throw "unavailable" }
    maxPendingEffects := settings.maxPendingEffects
    maxResourceScopes := settings.maxResourceScopes
    maxSubscriptions := settings.maxSubscriptions
    maxRetainedBindings := settings.maxRetainedBindings
    maxOutputsPerFrame := settings.maxOutputsPerFrame
    maxImmediateMessages := settings.maxImmediateMessages
    maxRetainedViews := settings.maxRetainedViews
    maxCapturedBindings := settings.maxCapturedBindings
    maxInputChars := settings.maxInputChars
    maxFrameChars := settings.maxFrameChars
  }
  application := settings.application
  snapshot := .ok
  message := fun _ => id
  maxApplicationMessages := settings.maxApplicationMessages

def configuration (settings : Settings effects Props Model Msg Output) :=
  programConfiguration settings.toProgram

def description (settings : Settings effects Props Model Msg Output) :=
  programDescription settings.toProgram

def create (settings : Settings effects Props Model Msg Output) :=
  programCreate settings.toProgram

end Web.Wasm.Application
