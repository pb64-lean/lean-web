import Wasm.Application
import Wasm.Browser
import Wasm.BrowserEvents

namespace Web.Wasm.RuntimeTest

private def assertEqual [DecidableEq α] [Repr α]
    (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw (IO.userError s!"{label}: expected {repr expected}, got {repr actual}")

private def ensure (condition : Bool) (label : String) : IO Unit :=
  unless condition do throw (IO.userError label)

inductive Operation where
  | delay
  | watch
  deriving BEq, Repr

def effects : EffectSig where
  Operation := Operation
  Result _ := String
  Error _ := String

private def interpreter : EffectInterpreter effects where
  task
    | .delay => pure {
        call := .sleep 1
        complete := fun completion => match completion with
          | .success _ .unit => pure (.ok "finished")
          | .failure _ error => pure (.error error.message)
          | _ => throw "Delay returned an incompatible host value"
      }
    | .watch => throw "Watch is a subscription source"
  subscription
    | .watch => pure {
        source := .dom "#watch" "change"
        decode := fun source => pure ((source.map (·.source)).mapError (·.message))
      }
    | .delay => throw "Delay is a task operation"

inductive Msg where
  | cancel
  | unwatch
  | rewatch
  | burst
  | tick
  | replaceEffects
  | startFirst
  | startSecond
  | cancelReplacement
  | cancelled
  | completed (value : String)
  | changed (value : String)
  | failed (value : String)
  deriving BEq, Repr

private def component : Component effects Unit Nat Msg Unit (Html Msg) where
  init _ := 0
  receive _ _ state := .stay state
  activate _ _ := ⟨[
    .start ⟨"work"⟩ {
      task := (Task.perform (effects := effects) .delay).bind fun result => .pure <| match result with
        | .ok value => .completed value
        | .error error => .failed error
      cancelled := some .cancelled
    },
    .setSubscription ⟨"watch"⟩ {
      operation := .watch
      success := .changed
      failure := .failed
    }
  ]⟩
  update _ state
    | .cancel => { state, plan := .single (.cancel ⟨"work"⟩) }
    | .unwatch => { state, plan := .single (.removeSubscription ⟨"watch"⟩) }
    | .rewatch => { state, plan := .single (.setSubscription ⟨"watch"⟩ {
        operation := .watch, success := .changed, failure := .failed
      }) }
    | .burst => { state, plan := ⟨[
        .start ⟨"first"⟩ { task := .pure .tick },
        .start ⟨"second"⟩ { task := .pure .tick }
      ]⟩ }
    | .tick => .stay (state + 1)
    | .replaceEffects => { state, plan := ⟨[
        .start ⟨"first-ready"⟩ { task := .pure .startFirst },
        .start ⟨"second-ready"⟩ { task := .pure .startSecond }
      ]⟩ }
    | .startFirst | .startSecond => { state, plan := .single (.start ⟨"replacement"⟩ {
        task := (Task.perform (effects := effects) .delay).bind fun result => .pure <| match result with
          | .ok value => .completed value
          | .error error => .failed error
      }) }
    | .cancelReplacement => { state, plan := .single (.cancel ⟨"replacement"⟩) }
    | .cancelled => .stay (state + 10)
    | .completed _ => .stay (state + 1)
    | .changed _ => .stay (state + 100)
    | .failed _ => .stay (state + 1000)
  view _ state := .text (toString state)

private def unitCodec : LeanWasm.Application.Codec Unit where
  encode _ := "null"
  decode source := if source == "null" then pure () else throw "Expected null"

private def settings : Runtime.Settings effects Unit Unit Nat Msg Unit where
  component := component
  interpreter := interpreter
  input := id
  initCodec := unitCodec
  outputCodec := unitCodec

structure BindingModel where
  selected : String := "Alice"
  actions : List String := []

inductive BindingMsg where
  | choose (value : String)

private def bindingComponent : Component effects Unit BindingModel BindingMsg Unit
    (Html BindingMsg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state
    | .choose value => .stay {
        selected := if state.selected == "Alice" then "Bob" else "Alice"
        actions := state.actions ++ [value]
      }
  view _ state := .element ⟨.html, "button"⟩ [] [] [{
    eventType := .click
    handle := fun _ => some (.choose state.selected)
    immediate := .callback fun _ => some {
      operation := .writeClipboard state.selected
      success := fun _ => some (.choose ("callback:" ++ state.selected))
      failure := fun _ _ => none
    }
  }] [.text state.selected]

private def bindingInput :=
  "{\"kind\":\"event\",\"binding\":\"root:event:0\",\"payload\":{" ++
  "\"facts\":{\"trusted\":true,\"cancelable\":true,\"bubbles\":true}," ++
  "\"modifiers\":{\"altKey\":false,\"controlKey\":false,\"metaKey\":false,\"shiftKey\":false}," ++
  "\"button\":\"0\",\"key\":\"\",\"code\":\"\",\"repeating\":false,\"composing\":false," ++
  "\"value\":\"\",\"inputType\":\"\",\"data\":null,\"compositionData\":\"\",\"selection\":null}}"

private def bindingSettings (retained : Nat := 1025) :
    Runtime.Settings effects Unit Unit BindingModel BindingMsg Unit where
  component := bindingComponent
  interpreter := interpreter
  input := id
  initCodec := unitCodec
  outputCodec := unitCodec
  maxRetainedViews := retained

private def bindingChecks : IO Unit := do
  let description := Runtime.description (bindingSettings 2)
  let initial ← IO.ofExcept (description.init ())
  assertEqual "initial view generation" initial.model.bindingGeneration 1
  ensure (!(description.update initial.model (.binding initial.model.bindingGeneration bindingInput)).isOk)
    "A component accepted input before activation"
  let initial ← IO.ofExcept (description.update initial.model (.activate #[]))
  let first ← IO.ofExcept (description.update initial.model
    (.binding initial.model.bindingGeneration bindingInput))
  assertEqual "first displayed handler keeps its value" first.model.component.state.actions ["Alice"]
  assertEqual "first binding changes the current handler" first.model.component.state.selected "Bob"
  let query ← IO.ofExcept (LeanWasm.Json.Parser.parse ("{\"kind\":\"immediate\",\"generation\":\"" ++
    toString initial.model.bindingGeneration ++ "\",\"binding\":\"root:event:0\",\"event\":{}}"))
  let selected ← IO.ofExcept (description.query first.model query)
  assertEqual "synchronous selection uses the displayed state" selected.encode
    "{\"kind\":\"writeClipboard\",\"value\":\"Alice\"}"
  let callbackInput := "{\"kind\":\"immediateCallback\",\"binding\":\"root:event:0\",\"payload\":{" ++
    "\"event\":{},\"outcome\":{\"ok\":true,\"value\":\"\"}}}"
  let callback ← IO.ofExcept (description.update first.model
    (.binding initial.model.bindingGeneration callbackInput))
  assertEqual "callback completion uses its original captured state"
    callback.model.component.state.actions ["Alice", "callback:Alice"]
  let second ← IO.ofExcept (description.update first.model
    (.binding initial.model.bindingGeneration bindingInput))
  assertEqual "queued binding uses the handler from its displayed view"
    second.model.component.state.actions ["Alice", "Alice"]
  ensure (match description.update second.model
      (.binding initial.model.bindingGeneration bindingInput) with
    | .error error => error.contains "no longer available"
    | .ok _ => false) "An expired binding generation did not fail explicitly"
  ensure (!(description.query second.model query).isOk)
    "A synchronous callback accepted an expired binding generation"
  let encoded := "{\"kind\":\"binding\",\"generation\":\"" ++
    toString second.model.bindingGeneration ++ "\",\"value\":" ++ bindingInput ++ "}"
  let decoded ← IO.ofExcept (description.messageCodec.decode encoded)
  match decoded with
  | .binding generation _ =>
      assertEqual "binding generation survives the browser codec"
        generation second.model.bindingGeneration
  | _ => throw (IO.userError "Binding command decoded as another message")

private def runtimeChecks : IO Unit := do
  let description := Runtime.description settings
  assertEqual "retained subscription binding limit"
    (Runtime.description { settings with maxRetainedBindings := 17 }).maxRetainedBindings 17
  let initial ← IO.ofExcept (description.init ())
  assertEqual "initial rendering starts no task" initial.effects.size 0
  assertEqual "initial rendering installs no subscription" initial.model.subscriptions.size 0
  let initial ← IO.ofExcept (description.update initial.model (.activate #[]))
  ensure (!(description.update initial.model (.activate #[])).isOk) "A component activated twice"
  assertEqual "activation starts one task" initial.effects.size 1
  assertEqual "activation installs one subscription" initial.model.subscriptions.size 1
  assertEqual "activation tracks cancellation" initial.model.tasks.size 1
  let cancellation ← IO.ofExcept (description.update initial.model (.application .cancel))
  assertEqual "task cancellation reaches component state" cancellation.model.component.state 10
  assertEqual "task cancellation reaches the host" cancellation.cancelEffects (initial.effects.map (·.key))
  assertEqual "subscription survives unrelated task cancellation"
    cancellation.model.subscriptions.size 1
  let some subscription := (description.subscriptions initial.model)[0]?
    | throw (IO.userError "Activation subscription is missing")
  let rewatched ← IO.ofExcept (description.update initial.model (.application .rewatch))
  let some replacement := (description.subscriptions rewatched.model)[0]?
    | throw (IO.userError "Replacement subscription is missing")
  ensure (replacement.key != subscription.key) "Explicit subscription replacement kept its consumed lifetime"
  let unchanged ← IO.ofExcept (description.update initial.model (.application .tick))
  assertEqual "Unrelated updates keep subscription identity"
    ((description.subscriptions unchanged.model)[0]?.map (·.key)) (some subscription.key)
  let event ← IO.ofExcept (subscription.decode
    (.ok {source := "{\"type\":\"change\",\"target\":{\"value\":\"next\"}}"}))
  let changed ← IO.ofExcept (description.update initial.model event)
  assertEqual "subscription result reaches component update" changed.model.component.state 100
  let failure ← IO.ofExcept (subscription.decode
    (.error { code := .unavailable, message := "subscription target is missing" }))
  let failed ← IO.ofExcept (description.update initial.model failure)
  assertEqual "subscription setup failure reaches component update" failed.model.component.state 1000
  let unwatched ← IO.ofExcept (description.update initial.model (.application .unwatch))
  assertEqual "subscription removal updates the next frame" unwatched.model.subscriptions.size 0
  let some effect := initial.effects[0]?
    | throw (IO.userError "Activation effect is missing")
  let completion ← IO.ofExcept (effect.resume (.success 1 .unit))
  let completed ← IO.ofExcept (description.update initial.model completion)
  assertEqual "task continuation remains in Lean" completed.model.component.state 1
  let limited := Runtime.description { settings with maxImmediateMessages := 1 }
  ensure (match limited.update initial.model (.application .burst) with
    | .error _ => true
    | .ok _ => false) "Immediate message budget was reused across sibling tasks"
  let replaced ← IO.ofExcept (description.update initial.model (.application .replaceEffects))
  assertEqual "same-transition replacement emits one final effect" replaced.effects.size 1
  ensure (replaced.effects.all fun effect => !replaced.cancelEffects.contains effect.key)
    "The final replacement effect was cancelled"

private def browserChecks : IO Unit := do
  let task ← IO.ofExcept (Browser.interpreter.task .monotonicNanos)
  let clock : Except LeanWasm.Browser.HostError UInt64 :=
    ← IO.ofExcept (task.complete (.success 7 (.timestamp 42)))
  ensure (match clock with | .ok value => value == (42 : UInt64) | .error _ => false)
    "Clock completion did not retain UInt64"
  let storage ← IO.ofExcept (Browser.interpreter.task
    (.storageGet .local "theme"))
  let stored ← IO.ofExcept (storage.complete (.success 8 .unit))
  ensure (match stored with | .ok none => true | _ => false)
    "Missing storage value did not remain optional"
  let source := "{\"type\":\"keydown\",\"bubbles\":true,\"cancelable\":true," ++
    "\"defaultPrevented\":false,\"timeStamp\":12.5,\"key\":\"Enter\"," ++
    "\"ctrlKey\":true,\"target\":{\"value\":\"query\",\"checked\":false}}"
  let snapshot ← IO.ofExcept (Browser.Events.Snapshot.decode source)
  assertEqual "event decoder retains key" snapshot.key "Enter"
  assertEqual "event decoder retains target value" snapshot.value "query"
  let source := Browser.Events.window "resize"
  let binding ← IO.ofExcept (Browser.Events.interpreter.subscription source)
  ensure (binding.source == .dom ":window" "resize" {}) "Window subscription source changed"
  let combined := EffectInterpreter.sum Browser.interpreter Browser.Events.interpreter
  let combinedTask ← IO.ofExcept (combined.task (.inl .monotonicNanos))
  let combinedClock : Except LeanWasm.Browser.HostError UInt64 :=
    ← IO.ofExcept (combinedTask.complete (.success 9 (.timestamp 84)))
  ensure (match combinedClock with | .ok value => value == (84 : UInt64) | .error _ => false)
    "Composed task interpreter changed its dependent result"
  let combinedSubscription ← IO.ofExcept (combined.subscription (.inr source))
  ensure (combinedSubscription.source == .dom ":window" "resize" {}) "Composed subscription source changed"

private def routeChecks : IO Unit := do
  let routes : Application.RoutePolicy := .patterns #[
    { segments := #[] },
    { segments := #[.literal "projects", .parameter] },
    { segments := #[.literal "assets"], allowRemainder := true }
  ]
  assertEqual "root route matches" (routes.accepts "/") true
  assertEqual "parameter route matches" (routes.accepts "/projects/42?tab=board") true
  assertEqual "parameter route requires a segment" (routes.accepts "/projects/") false
  assertEqual "prefix route matches descendants" (routes.accepts "/assets/icons/save.svg") true
  assertEqual "unknown route is rejected" (routes.accepts "/settings") false
  let unicode : Application.RoutePolicy := .patterns #[{ segments := #[.literal "café?#"] }]
  assertEqual "encoded route literal matches" (unicode.accepts "/caf%C3%A9%3F%23") true
  assertEqual "malformed encoding is rejected" (routes.accepts "/projects/%GG") false
  assertEqual "encoded separators are rejected" (routes.accepts "/projects/a%2Fb") false
  let invalid : Application.RoutePolicy := .patterns #[{
    segments := #[.literal "bad/segment"]
  }]
  ensure (match invalid.validate with | .error _ => true | .ok _ => false)
    "Invalid route literal was accepted"

private def applicationChecks : IO Unit := do
  let environment : Application.Environment := {
    path := "/", year := 2026, month := 9, day := 14
  }
  let configured : Application.Settings effects Unit Nat Msg Unit := {
    component := { component with activate := fun _ _ => ⟨[]⟩ }
    interpreter
    application := {
      host := "#app", props := fun _ => ()
      presentation := fun _ => { title := "Application" }
      restorePreference := fun key _ => match key with
        | "replace" => #[.startFirst, .startSecond]
        | "cancel" => #[.startFirst, .cancelReplacement]
        | _ => #[]
    }
  }
  let description := Application.description configured
  let initial ← IO.ofExcept (description.init environment)
  ensure (!(description.update initial.model (.restore "replace" none)).isOk)
    "Preferences started work before activation"
  let initial ← IO.ofExcept (description.update initial.model (.component (.activate #[])))
  let restricted := Application.description { configured with
    application := { configured.application with routes := .patterns #[{ segments := #[] }] } }
  ensure (!(restricted.init { environment with path := "/blocked" }).isOk)
    "Initial route bypassed route policy"
  ensure (!(restricted.update initial.model (.component (.receive { environment with path := "/blocked" }))).isOk)
    "Received route bypassed route policy"
  let replaced ← IO.ofExcept (description.update initial.model (.restore "replace" none))
  assertEqual "application batch keeps the final same-key request" replaced.effects.size 1
  assertEqual "application message batches retain one frame"
    replaced.model.bindingGeneration (initial.model.bindingGeneration + 1)
  let cancelled ← IO.ofExcept (description.update initial.model (.restore "cancel" none))
  assertEqual "application batch does not issue work cancelled in that batch" cancelled.effects.size 0
  assertEqual "application batch removes the cancelled continuation" cancelled.model.tasks.size 0
  let runtime ← Application.create configured
  let initialized ← runtime.dispatch (
    "{\"version\":" ++ toString LeanWasm.Application.protocolVersion ++ ",\"kind\":\"initialize\",\"session\":\"batch\"," ++
    "\"scope\":{\"slot\":1,\"generation\":1},\"payload\":" ++
    "{\"path\":\"/\",\"year\":2026,\"month\":9,\"day\":14}}")
  ensure (initialized.contains "\"kind\":\"frame\"") ("Batch runtime did not initialize: " ++ initialized)
  let activated ← runtime.dispatch (
    "{\"version\":" ++ toString LeanWasm.Application.protocolVersion ++ ",\"kind\":\"dispatch\",\"session\":\"batch\",\"payload\":" ++
    "{\"kind\":\"activate\",\"bindings\":[]}}")
  ensure (activated.contains "\"kind\":\"frame\"") "Batch runtime did not activate"
  let dispatch := fun key => runtime.dispatch (
    "{\"version\":" ++ toString LeanWasm.Application.protocolVersion ++ ",\"kind\":\"dispatch\",\"session\":\"batch\",\"payload\":" ++
    "{\"kind\":\"restore\",\"key\":\"" ++ key ++ "\",\"value\":null}}")
  let replaced ← dispatch "replace"
  ensure (replaced.contains "\"requestId\":\"1\"") "Batched replacement did not reach the host"
  ensure (!(replaced.contains "\"requestId\":\"2\"")) "Superseded request reached the host"
  let cancelled ← dispatch "cancel"
  ensure (cancelled.contains "\"effects\":[]") "Cancelled batched request reached the host"
  ensure (cancelled.contains "\"cancellations\":[\"1\"]")
    "Batch cancellation did not cancel work issued by an earlier frame"

private def keyboardChecks : IO Unit := do
  let configured : Application.Settings effects Unit BindingModel BindingMsg Unit := {
    component := bindingComponent
    interpreter
    application := {
      host := "#app", props := fun _ => ()
      presentation := fun _ => { title := "Confirmation" }
      keyboardRules := fun state => #[{
        pattern := { keys := #["Enter"] }
        result := { commands := #[.send (.choose state.state.selected)] }
      }]
    }
    maxRetainedViews := 2
  }
  let description := Application.description configured
  let initial ← IO.ofExcept (description.init {
    path := "/", year := 2026, month := 9, day := 14
  })
  let initial ← IO.ofExcept (description.update initial.model (.component (.activate #[])))
  let switched ← IO.ofExcept (description.update initial.model (.component (.application (.choose "switch"))))
  assertEqual "queued update changes worker selection" switched.model.component.state.selected "Bob"
  let enter : Web.Browser.Application.Keyboard := {
    key := "Enter", control := false, metaKey := false, alt := false, shift := false,
    editing := false, composing := false, repeated := false
  }
  let confirmed ← IO.ofExcept (description.update switched.model
    (.keyboard initial.model.bindingGeneration enter))
  assertEqual "keyboard action uses the selection in its displayed frame"
    confirmed.model.component.state.actions ["switch", "Alice"]
  ensure (!(description.update confirmed.model (.keyboard initial.model.bindingGeneration enter)).isOk)
    "Expired keyboard frame selected a current-state action"
  let encoded := "{\"kind\":\"keyboard\",\"generation\":\"2\",\"value\":{" ++
    "\"key\":\"Enter\",\"control\":false,\"metaKey\":false,\"alt\":false," ++
    "\"shift\":false,\"editing\":false,\"composing\":false,\"repeated\":false}}"
  match ← IO.ofExcept (description.messageCodec.decode encoded) with
  | .keyboard generation _ => assertEqual "keyboard codec retains displayed generation" generation 2
  | _ => throw (IO.userError "Keyboard command decoded as another message")
  ensure (!(description.messageCodec.decode (encoded.replace "\"generation\":\"2\"," "")).isOk)
    "Keyboard input without a displayed generation was accepted"

private def queuedInteractionChecks : IO Unit := do
  let configured : Application.Settings effects Unit BindingModel BindingMsg Unit := {
    component := bindingComponent
    interpreter
    application := {
      host := "#app", props := fun _ => ()
      presentation := fun _ => { title := "Queued interactions" }
    }
    maxRetainedViews := 4
  }
  let description := Application.description configured
  let environment : Application.Environment := { path := "/", year := 2026, month := 9, day := 15 }
  ensure (!(description.init { environment with bootstrap := some "{}" }).isOk)
    "An application without hydration accepted a server snapshot"
  let initial ← IO.ofExcept (description.init environment)
  let active ← IO.ofExcept (description.update initial.model (.component (.activate #[])))
  let generation := active.model.bindingGeneration
  let mut state := active.model
  for index in [1, 2, 3] do
    let next ← IO.ofExcept (description.update state (.component (.binding generation bindingInput)))
    state := next.model
    assertEqual "each queued interaction is delivered" state.component.state.actions.length index
    assertEqual "one generation per presented frame" state.bindingGeneration (generation + index)
  assertEqual "queued handlers preserve their displayed value"
    state.component.state.actions ["Alice", "Alice", "Alice"]

private def configurationChecks : IO Unit := do
  let configured : Application.Settings effects Unit Nat Msg Unit := {
    component, interpreter
    application := {
      host := "#configuration-root", props := fun _ => ()
      presentation := fun _ => { title := "Configured" }
    }
    maxOutputsPerFrame := 1500
    maxRetainedViews := 33
    maxInputChars := 1000
    maxFrameChars := 2000
  }
  let source ← IO.ofExcept (Application.configuration configured)
  let .object values ← IO.ofExcept (LeanWasm.Json.Parser.parse source)
    | throw (IO.userError "Application configuration must be a JSON object")
  let get := fun name => (values.find? (·.1 == name)).map (fun pair => pair.2.encode)
  assertEqual "Application host reaches browser configuration"
    (get "host") (some "\"#configuration-root\"")
  assertEqual "Input limit permits UTF-8 expansion" (get "maxInputBytes") (some "4000")
  assertEqual "Output limit permits UTF-8 expansion" (get "maxOutputBytes") (some "8000")
  assertEqual "Host parser permits UTF-16 expansion" (get "maxJsonChars") (some "4000")
  assertEqual "Worker limit includes encoded envelope" (get "maxMessageBytes") (some "81536")
  assertEqual "Custom output limit reaches host configuration" (get "maxOutputs") (some "1500")
  assertEqual "Queue fits retained views" (get "maxQueuedCommands") (some "32")
  let description := Application.description configured
  assertEqual "Lean input limit is retained" description.maxInputChars 1000
  assertEqual "Lean frame limit is retained" description.maxFrameChars 2000
  ensure (!(Application.configuration { configured with maxInputChars := 1073741824 }).isOk)
    "Configuration allowed input bytes beyond wasm32"
  ensure (!(Application.configuration { configured with maxRetainedViews := 1 }).isOk)
    "Configuration allowed a queue larger than retained views"

private def rawRenderingChecks : IO Unit := do
  for (mode, name) in [(Html.Raw.ServerMode.reject, "reject"), (.placeholder, "placeholder"), (.render, "render")] do
    let view : Html Unit := .raw {
      identity := "article", source := .deliberatelyTrusted "<strong>Article</strong>", server := mode }
    let encoded ← IO.ofExcept (encodeViewText view)
    ensure (encoded.contains ("\"server\":\"" ++ name ++ "\"")) "Raw HTML server mode changed in the Wasm view encoder"

def run : IO Unit := do
  runtimeChecks
  bindingChecks
  browserChecks
  routeChecks
  applicationChecks
  keyboardChecks
  configurationChecks
  rawRenderingChecks
  queuedInteractionChecks

end Web.Wasm.RuntimeTest

def main : IO Unit := Web.Wasm.RuntimeTest.run
