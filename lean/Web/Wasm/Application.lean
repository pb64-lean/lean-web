import Browser.Application.Model
import Wasm.Component

namespace Web.Wasm.Application

abbrev Environment := Web.Browser.Application.Environment

structure ClientCommand where
  kind : String
  first : String := ""
  second : String := ""

inductive Message (Msg : Type) where
  | component (value : Runtime.Message Environment Msg)
  | keyboard (value : Web.Browser.Application.Keyboard)
  | restore (key : String) (value : Option String)

structure Settings (Props Model Msg Output : Type) where
  component : Component Web.Http.effects Props Model Msg Output (Html Msg)
  application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output
  maxPendingEffects : Nat := 1024
  maxOutputsPerFrame : Nat := 1024

private def boolText (value : Bool) : String := if value then "true" else "false"

private def optionBoolText : Option Bool → String
  | none => "null"
  | some value => boolText value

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

private def environmentCodec : LeanWasm.Application.Codec Environment where
  encode value :=
    "{\"path\":" ++ LeanWasm.Wire.jsonString value.path ++
      ",\"year\":" ++ toString value.year ++
      ",\"month\":" ++ toString value.month ++
      ",\"day\":" ++ toString value.day ++ "}"
  decode source := do
    let value ← LeanWasm.Json.Parser.parse source
    let .object fields := value | throw "The browser environment must be an object"
    let string name := do
      let some (_, .string value) := fields.find? (fun field => field.1 == name)
        | throw s!"The browser environment requires text field {name}"
      pure value
    let natural name := do
      let some (_, .number value) := fields.find? (fun field => field.1 == name)
        | throw s!"The browser environment requires numeric field {name}"
      let some value := value.toNat?
        | throw s!"The browser environment field {name} must be a natural number"
      pure value
    return ⟨← string "path", ← natural "year", ← natural "month", ← natural "day"⟩

private def keyboard (value : LeanWasm.Json.Value) : Except String Web.Browser.Application.Keyboard := do
  let .object fields := value | throw "A keyboard message value must be an object"
  let string name := do
    let some (_, .string value) := fields.find? (fun field => field.1 == name)
      | throw s!"A keyboard message requires text field {name}"
    pure value
  let boolean name := do
    let some (_, .bool value) := fields.find? (fun field => field.1 == name)
      | throw s!"A keyboard message requires boolean field {name}"
    pure value
  return ⟨← string "key", ← boolean "control", ← boolean "metaKey", ← boolean "alt",
    ← boolean "shift", ← boolean "editing", ← boolean "composing", ← boolean "repeated"⟩

private def messageCodec (base : LeanWasm.Application.Codec (Runtime.Message Environment Msg)) :
    LeanWasm.Application.Codec (Message Msg) where
  encode
    | .component value => base.encode value
    | .keyboard _ | .restore _ _ => "null"
  decode source := do
    let value ← LeanWasm.Json.Parser.parse source
    let .object fields := value | throw "A browser application message must be an object"
    match fields.find? (fun field => field.1 == "kind") with
    | some (_, .string "keyboard") =>
        let some (_, value) := fields.find? (fun field => field.1 == "value")
          | throw "A keyboard message requires a value"
        return .keyboard (← keyboard value)
    | some (_, .string "restore") =>
        let some (_, .string key) := fields.find? (fun field => field.1 == "key")
          | throw "A preference restore message requires a key"
        let some (_, value) := fields.find? (fun field => field.1 == "value")
          | throw "A preference restore message requires a value"
        match value with
        | .null => return .restore key none
        | .string value => return .restore key (some value)
        | _ => throw "A preference restore value must be text or null"
    | _ => return .component (← base.decode source)

private def clientCommandCodec : LeanWasm.Application.Codec ClientCommand where
  encode value :=
    "{\"kind\":" ++ LeanWasm.Wire.jsonString value.kind ++
      ",\"first\":" ++ LeanWasm.Wire.jsonString value.first ++
      ",\"second\":" ++ LeanWasm.Wire.jsonString value.second ++ "}"
  decode _ := throw "Client commands only travel from Lean to the browser"

private def clientCommand : Web.Browser.Application.Command Msg → Option ClientCommand
  | .send _ => none
  | .focus selector => some ⟨"focus", selector, ""⟩
  | .navigate path => some ⟨"navigate", path, ""⟩
  | .store key value => some ⟨"store", key, value⟩

private def mapEffect (value : LeanWasm.Application.Effect (Runtime.Message Environment Msg)) :
    LeanWasm.Application.Effect (Message Msg) := {
  key := value.key
  call := value.call
  resume := fun completion => return .component (← value.resume completion)
}

private def mapSubscription (value : LeanWasm.Application.Subscription (Runtime.Message Environment Msg)) :
    LeanWasm.Application.Subscription (Message Msg) := {
  key := value.key
  selector := value.selector
  eventType := value.eventType
  options := value.options
  decode := fun source => return .component (← value.decode source)
}

private structure Pending (Props Model Msg Output : Type) where
  state : ComponentState Props Model
  effects : Array (LeanWasm.Application.Effect (Message Msg)) := #[]
  cancellations : Array String := #[]
  commands : List (Web.Browser.Application.Command Msg) := []
  client : Array ClientCommand := #[]

private def addTransition
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (pending : Pending Props Model Msg Output)
    (transition : LeanWasm.Application.Transition (ComponentState Props Model)
      (Runtime.Message Environment Msg) Output) : Pending Props Model Msg Output := {
  state := transition.model
  effects := pending.effects ++ transition.effects.map mapEffect
  cancellations := pending.cancellations ++ transition.cancelEffects
  commands := pending.commands ++ transition.outputs.toList.flatMap
    (application.output transition.model · |>.toList)
  client := pending.client
}

private partial def finish
    (base : LeanWasm.Application.Description (ComponentState Props Model) Environment
      (Runtime.Message Environment Msg) String Output)
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (fuel : Nat) (pending : Pending Props Model Msg Output) : Except String
      (LeanWasm.Application.Transition (ComponentState Props Model) (Message Msg) ClientCommand) := do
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
          if fuel == 0 then throw "Browser command message limit exceeded"
          let next ← base.update pending.state (.application message)
          finish base application (fuel - 1) (addTransition application { pending with commands := rest } next)
      | command =>
          let some value := clientCommand command | throw "Unknown browser client command"
          finish base application fuel { pending with commands := rest, client := pending.client.push value }

private def promote
    (base : LeanWasm.Application.Description (ComponentState Props Model) Environment
      (Runtime.Message Environment Msg) String Output)
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (transition : LeanWasm.Application.Transition (ComponentState Props Model)
      (Runtime.Message Environment Msg) Output) : Except String
      (LeanWasm.Application.Transition (ComponentState Props Model) (Message Msg) ClientCommand) :=
  finish base application 1024 (addTransition application { state := transition.model } transition)

private def dialog (value : Web.Browser.Application.Dialog) : String :=
  "{\"key\":" ++ LeanWasm.Wire.jsonString value.key ++
    ",\"selector\":" ++ LeanWasm.Wire.jsonString value.selector ++
    ",\"initialFocus\":" ++ LeanWasm.Wire.jsonString value.initialFocus ++
    ",\"fallbackFocus\":" ++ LeanWasm.Wire.jsonString value.fallbackFocus ++ "}"

private def encodeView
    (application : Web.Browser.Application.Description Props (ComponentState Props Model) Msg Output)
    (html : String) (state : ComponentState Props Model) : String :=
  let presentation := application.presentation state
  "{\"html\":" ++ html ++
    ",\"host\":" ++ LeanWasm.Wire.jsonString application.host ++
    ",\"title\":" ++ LeanWasm.Wire.jsonString presentation.title ++
    ",\"dialogs\":[" ++ String.intercalate "," (presentation.dialogs.toList.map dialog) ++ "]" ++
    ",\"routeFocus\":" ++ LeanWasm.Wire.jsonString application.routeFocus ++
    ",\"keyboardRules\":[" ++ String.intercalate ","
      ((application.keyboardRules state).toList.map keyboardRule) ++ "]" ++
    ",\"preferenceKeys\":[" ++ String.intercalate ","
      (application.preferenceKeys.toList.map LeanWasm.Wire.jsonString) ++ "]" ++
    ",\"modalBackground\":" ++ LeanWasm.Wire.jsonString application.modalBackground ++
    ",\"modalBodyClass\":" ++ LeanWasm.Wire.jsonString application.modalBodyClass ++ "}"

def description (settings : Settings Props Model Msg Output) :
    LeanWasm.Application.Description (ComponentState Props Model) Environment (Message Msg)
      String ClientCommand :=
  let base := Runtime.description {
    component := settings.component
    input := settings.application.props
    initCodec := environmentCodec
    outputCodec := { encode := fun _ => "null", decode := fun _ => throw "unavailable" }
    maxPendingEffects := settings.maxPendingEffects
    maxOutputsPerFrame := settings.maxOutputsPerFrame
  }
  {
    initCodec := environmentCodec
    messageCodec := messageCodec base.messageCodec
    viewCodec := LeanWasm.Application.Codec.rawJson
    outputCodec := clientCommandCodec
    init := fun input => base.init input >>= promote base settings.application
    update := fun state message => match message with
      | .component message => base.update state message >>= promote base settings.application
      | .restore key value =>
          let commands := (settings.application.restorePreference key value).toList.map
            Web.Browser.Application.Command.send
          finish base settings.application 1024 { state, commands }
      | .keyboard input =>
          let result := Web.Browser.Application.onKeyboard settings.application state input
          finish base settings.application 1024 { state, commands := result.commands.toList }
    view := fun state => return encodeView settings.application (← base.view state) state
    subscriptions := fun state => (base.subscriptions state).map mapSubscription
    maxPendingEffects := settings.maxPendingEffects
    maxOutputsPerFrame := settings.maxOutputsPerFrame
  }

end Web.Wasm.Application
