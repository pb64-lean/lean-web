import Forms.Controls
import Syntax.Html
import Wasm.Application
import Wasm.Browser
import Wasm.BrowserEvents

open scoped Web.Syntax

namespace Web.Integration.WasmEffectsFixture

abbrev effects := Web.Wasm.Browser.effects.sum Web.Wasm.Browser.Events.effects

private def editing (value : String) : Forms.EditingState :=
  { snapshot := { draft := .text value } }

private def editingText (state : Forms.EditingState) : String :=
  match state.snapshot.draft with
  | .text value => value
  | _ => ""

private def selectionDirection : Forms.SelectionDirection → String
  | .forward => "forward"
  | .backward => "backward"
  | .none => "none"

private def editingSelection (state : Forms.EditingState) : String :=
  match state.snapshot.selection with
  | some selection =>
      s!"{selection.start.value}:{selection.stop.value}:{selectionDirection selection.direction}"
  | none => "none"

structure Model where
  path : String
  draft : Forms.EditingState := editing "initial"
  clockReady : Bool := false
  hostTitle : String := ""
  cancellations : Nat := 0
  elementEvents : Nat := 0
  documentEvents : Nat := 0
  windowEvents : Nat := 0
  onceEvents : Nat := 0
  onceRestarts : Nat := 0
  subscriptionsActive : Bool := true
  rapidCount : Nat := 0
  peopleReversed : Bool := false
  chosenPeople : List String := []
  confirmTarget : String := "Alice"
  confirmedPeople : List String := []
  staleCompletions : Nat := 0
  raceObserved : Bool := false
  error : String := ""
  mediaMatches : Bool := false
  resizeWidth : Nat := 0
  boxWidth : Nat := 120
  intersectionVisible : Bool := false
  pushMessages : Nat := 0
  setupFailures : Nat := 0
  conditionalVisible : Bool := true
  conditionalEvents : Nat := 0
  conditionalEffect : Bool := false
  socket : Option LeanWasm.Browser.Handle := none
  socketText : String := ""
  socketBytes : Nat := 0
  socketClosed : Bool := false

inductive Msg where
  | clockReady
  | hostTitle (title : String)
  | timerFinished
  | timerCancelled
  | replaceTimer
  | cancelTimer
  | removeSubscriptions
  | onceEvent
  | restartOnce
  | elementEvent
  | documentEvent
  | windowEvent
  | increment
  | choosePerson (name : String)
  | confirmPerson (name : String)
  | startRace
  | replaceRace
  | raceFinished
  | witnessFinished
  | edit (input : Forms.Input)
  | navigate (path : String)
  | failed (message : String)
  | media (value : Wasm.Browser.Events.MediaQuerySnapshot)
  | resize (value : Wasm.Browser.Events.ResizeSnapshot)
  | intersection (value : Wasm.Browser.Events.IntersectionSnapshot)
  | push (payload : String)
  | socket (value : Wasm.Browser.Events.WebSocketEvent)
  | socketSent
  | setupFailed
  | toggleConditional
  | conditionalEvent
  | conditionalEffect
  | widen

inductive Output where
  | navigate (path : String)
  | configurationBoundary

private def clock : Task effects Msg :=
  (Web.Wasm.Browser.monotonicNanos.bind fun result => .pure <| match result with
    | .ok _ => .clockReady
    | .error error => .failed error.message).left

private def timer : Task effects Msg :=
  (Web.Wasm.Browser.sleep 60000 |>.bind fun result => .pure <| match result with
    | .ok _ => .timerFinished
    | .error error => .failed error.message).left

private def delayed (milliseconds : UInt64) (message : Msg) : Task effects Msg :=
  (Web.Wasm.Browser.sleep milliseconds |>.bind fun result => .pure <| match result with
    | .ok _ => message
    | .error error => .failed error.message).left

private def timerStart : TaskStart effects Msg := {
  task := timer
  cancelled := some .timerCancelled
}

private def eventSubscription (source : Web.Wasm.Browser.Events.Source) (message : Msg) :
    Subscription effects Msg :=
  (Web.Wasm.Browser.Events.subscribe source (fun _ => message) .failed).right

private def onceDirective : Directive effects Msg := .setSubscription ⟨"once"⟩
  (eventSubscription (Web.Wasm.Browser.Events.element "#observed" "fixture-once" { once := true }) .onceEvent)

private def activation : Plan effects Msg := ⟨[
  .setSubscription ⟨"media"⟩ ((Wasm.Browser.Events.subscribe (.mediaQuery "(min-width: 1000px)") .media .failed).right),
  .setSubscription ⟨"resize"⟩ ((Wasm.Browser.Events.subscribe (.resize "#geometry-target") .resize .failed).right),
  .setSubscription ⟨"intersection"⟩ ((Wasm.Browser.Events.subscribe (.intersection "#geometry-target") .intersection .failed).right),
  .setSubscription ⟨"push"⟩ ((Wasm.Browser.Events.subscribe (.extension "fixture.push" "null") .push .failed).right),
  .setSubscription ⟨"socket"⟩ ((Wasm.Browser.Events.subscribe (.webSocket "/fixture-websocket") .socket .failed).right),
  .setSubscription ⟨"missing"⟩ ((Wasm.Browser.Events.subscribe (Wasm.Browser.Events.element "#absent" "click") (fun _ => .increment) (fun _ => .setupFailed)).right),
  .setSubscription ⟨"conditional"⟩ ((Wasm.Browser.Events.subscribe (Wasm.Browser.Events.element "#conditional-target" "fixture") (fun _ => .conditionalEvent) (fun _ => .setupFailed)).right),
  onceDirective,
  .start ⟨"clock"⟩ { task := clock },
  .start ⟨"host-title"⟩ { task :=
    (({
      name := "fixture.documentTitle"
      input := LeanWasm.Application.Codec.unit
      output := LeanWasm.Application.Codec.json String
    } : Wasm.Browser.Extension Unit String).callText () |>.bind fun result =>
      .pure <| match result with
      | .ok title => .hostTitle title
      | .error error => .failed error.message).left },
  .start ⟨"timer"⟩ timerStart,
  .setSubscription ⟨"element"⟩
    (eventSubscription (Web.Wasm.Browser.Events.element "#observed" "fixture") .elementEvent),
  .setSubscription ⟨"document"⟩
    (eventSubscription (Web.Wasm.Browser.Events.document "visibilitychange") .documentEvent),
  .setSubscription ⟨"window"⟩
    (eventSubscription (Web.Wasm.Browser.Events.window "resize") .windowEvent)
]⟩

private def htmlAttr (name value : String) : Html.Attribute :=
  .text ⟨none, name⟩ (some value)

private def button (id label : String) (message : Msg) : Html Msg :=
  html! button [id := id, type := "button", on click := fun _ => some message] {
    {Html.text label}
  }

private def people (model : Model) : Html Msg :=
  let names := if model.peopleReversed then ["Bob", "Alice"] else ["Alice", "Bob"]
  .keyed "fixture-people" (names.map fun name =>
    (name, button ("person-" ++ name.toLower) name (.choosePerson name)))

private def view (environment : Wasm.Application.Environment) (model : Model) : Html Msg :=
  let execution := environment.runtime.map
    (fun info => if info.execution == .worker then "worker" else "main") |>.getD "missing"
  html! main [id := "fixture", attr "data-runtime" := execution] {
    h1 { "Generic Wasm effects" },
    output [id := "media-matches"] { {Html.text (toString model.mediaMatches)} },
    output [id := "resize-width"] { {Html.text (toString model.resizeWidth)} },
    output [id := "intersection-visible"] { {Html.text (toString model.intersectionVisible)} },
    output [id := "push-messages"] { {Html.text (toString model.pushMessages)} },
    output [id := "setup-failures"] { {Html.text (toString model.setupFailures)} },
    output [id := "conditional-events"] { {Html.text (toString model.conditionalEvents)} },
    output [id := "conditional-effect"] { {Html.text (toString model.conditionalEffect)} },
    output [id := "socket-text"] { {Html.text model.socketText} },
    output [id := "socket-bytes"] { {Html.text (toString model.socketBytes)} },
    output [id := "socket-closed"] { {Html.text (toString model.socketClosed)} },
    div [id := "geometry-target", attr "class" := if model.boxWidth == 240 then "geometry wide" else "geometry"] { "Observed geometry" },
    {if model.conditionalVisible then html! div [id := "conditional-target"] { "Conditional target" } else Html.text ""},
    {button "toggle-conditional" "Toggle conditional target" .toggleConditional},
    {button "widen" "Widen observed box" .widen},
    output [id := "path"] { {Html.text model.path} },
    output [id := "clock-ready"] { {Html.text (toString model.clockReady)} },
    output [id := "host-title"] { {Html.text model.hostTitle} },
    output [id := "cancellations"] { {Html.text (toString model.cancellations)} },
    output [id := "element-events"] { {Html.text (toString model.elementEvents)} },
    output [id := "document-events"] { {Html.text (toString model.documentEvents)} },
    output [id := "window-events"] { {Html.text (toString model.windowEvents)} },
    output [id := "once-events"] { {Html.text (toString model.onceEvents)} },
    output [id := "once-restarts"] { {Html.text (toString model.onceRestarts)} },
    {button "restart-once" "Restart once subscription" .restartOnce},
    output [id := "subscriptions-active"] { {Html.text (toString model.subscriptionsActive)} },
    output [id := "rapid-count"] { {Html.text (toString model.rapidCount)} },
    {button "rapid-increment" "Increment" .increment},
    div [id := "people"] { {people model} },
    output [id := "chosen-people"] { {Html.text (String.intercalate "," model.chosenPeople)} },
    section [id := "confirmation", attr "role" := "dialog", attr "aria-label" := "Confirmation"] {
      p [id := "confirmation-label"] { {Html.text ("Confirm " ++ model.confirmTarget)} },
      {button "confirm-person" ("Confirm " ++ model.confirmTarget) (.confirmPerson model.confirmTarget)},
      output [id := "confirmed-people"] {
        {Html.text (String.intercalate "," model.confirmedPeople)}
      }
    },
    output [id := "stale-completions"] { {Html.text (toString model.staleCompletions)} },
    output [id := "race-observed"] { {Html.text (toString model.raceObserved)} },
    {button "start-race" "Start replacement race" .startRace},
    {button "replace-race" "Replace pending work" .replaceRace},
    div [id := "observed"] { "subscription target" },
    label [for := "draft"] {
      "Draft",
      {Forms.textInput {
        identity := "fixture-draft"
        state := model.draft
        handle := some ∘ .edit
      } [htmlAttr "id" "draft"]}
    },
    output [id := "draft-value"] { {Html.text (editingText model.draft)} },
    output [id := "draft-selection"] { {Html.text (editingSelection model.draft)} },
    {button "replace-timer" "Replace timer" .replaceTimer},
    {button "cancel-timer" "Cancel timer" .cancelTimer},
    {button "remove-subscriptions" "Remove subscriptions" .removeSubscriptions},
    {button "supported-route" "Supported route" (.navigate "/next")},
    {button "unsupported-route" "Unsupported route" (.navigate "/blocked")},
    {button "external-route" "External route" (.navigate "https://example.com/")},
    p [id := "error"] { {Html.text model.error} }
  }

private def update (_ : Wasm.Application.Environment) (model : Model) : Msg →
    Step effects Model Msg Output
  | .media value => .stay { model with mediaMatches := value.«matches» }
  | .resize value => .stay { model with resizeWidth := value.contentRect.width.toUInt64.toNat }
  | .intersection value => .stay { model with intersectionVisible := value.isIntersecting }
  | .push payload => match LeanWasm.Application.Codec.json Nat |>.decode payload with
      | .ok count => .stay { model with pushMessages := count }
      | .error message => .stay { model with error := message }
  | .setupFailed => .stay { model with setupFailures := model.setupFailures + 1 }
  | .toggleConditional => {
      state := { model with conditionalVisible := !model.conditionalVisible }
      plan := .single (.start ⟨"conditional-effect"⟩ { task := delayed 1 .conditionalEffect }) }
  | .conditionalEvent => .stay { model with conditionalEvents := model.conditionalEvents + 1 }
  | .conditionalEffect => .stay { model with conditionalEffect := true }
  | .widen => .stay { model with boxWidth := 240 }
  | .socketSent => .stay model
  | .socket value =>
    let run := fun (task : Task Wasm.Browser.effects (Except LeanWasm.Browser.HostError Unit)) =>
      (task.bind fun result => .pure <| match result with | .ok _ => .socketSent | .error error => .failed error.message).left
    match value with
    | .opened handle _ => {
        state := { model with socket := some handle }
        plan := .single (.start ⟨"socket-send"⟩ { task := run (Wasm.Browser.webSocketSend handle (.text "Lean socket")) }) }
    | .message (.text text) => {
        state := { model with socketText := text }
        plan := model.socket.elim .empty fun handle => .single (.start ⟨"socket-send"⟩ {
          task := run (Wasm.Browser.webSocketSend handle (.bytes (ByteArray.mk #[0, 127, 255]))) }) }
    | .message (.bytes bytes) => {
        state := { model with socketBytes := bytes.size }
        plan := model.socket.elim .empty fun handle => .single (.start ⟨"socket-close"⟩ {
          task := run (Wasm.Browser.webSocketClose handle 1000 "done") }) }
    | .closed _ _ _ => .stay { model with socketClosed := true }
  | .clockReady => {
      state := { model with clockReady := true }
      outputs := List.replicate 1025 .configurationBoundary
    }
  | .timerFinished => .stay model
  | .onceEvent => .stay { model with onceEvents := model.onceEvents + 1 }
  | .restartOnce => { state := { model with onceRestarts := model.onceRestarts + 1 }, plan := .single onceDirective }
  | .hostTitle title => .stay { model with hostTitle := title }
  | .timerCancelled => .stay { model with cancellations := model.cancellations + 1 }
  | .replaceTimer => { state := model, plan := .single (.start ⟨"timer"⟩ timerStart) }
  | .cancelTimer => { state := model, plan := .single (.cancel ⟨"timer"⟩) }
  | .removeSubscriptions => { state := { model with subscriptionsActive := false }, plan := ⟨[
      .removeSubscription ⟨"element"⟩,
      .removeSubscription ⟨"document"⟩,
      .removeSubscription ⟨"window"⟩,
      .removeSubscription ⟨"media"⟩,
      .removeSubscription ⟨"resize"⟩,
      .removeSubscription ⟨"intersection"⟩,
      .removeSubscription ⟨"push"⟩,
      .removeSubscription ⟨"socket"⟩,
      .removeSubscription ⟨"conditional"⟩,
      .removeSubscription ⟨"missing"⟩
    ]⟩ }
  | .elementEvent => .stay { model with elementEvents := model.elementEvents + 1 }
  | .documentEvent => .stay { model with documentEvents := model.documentEvents + 1 }
  | .windowEvent => .stay { model with windowEvents := model.windowEvents + 1 }
  | .increment => .stay { model with rapidCount := model.rapidCount + 1 }
  | .choosePerson name => .stay {
      model with
      peopleReversed := true
      chosenPeople := model.chosenPeople ++ [name]
    }
  | .confirmPerson name => .stay {
      model with
      confirmTarget := if name == "Alice" then "Bob" else "Alice"
      confirmedPeople := model.confirmedPeople ++ [name]
    }
  | .startRace => { state := model, plan := .single (.start ⟨"race"⟩ {
      task := delayed 500 .raceFinished
      cancelled := some .timerCancelled
    }) }
  | .replaceRace => { state := model, plan := ⟨[
      .start ⟨"race"⟩ { task := delayed 60000 .raceFinished, cancelled := some .timerCancelled },
      .start ⟨"witness"⟩ { task := delayed 800 .witnessFinished }
    ]⟩ }
  | .raceFinished => .stay { model with staleCompletions := model.staleCompletions + 1 }
  | .witnessFinished => {
      state := { model with raceObserved := true }
      plan := .single (.cancel ⟨"race"⟩)
    }
  | .edit input => .stay { model with draft := Forms.reduce {} model.draft input }
  | .navigate path => { state := model, outputs := [.navigate path] }
  | .failed message => .stay { model with error := message }

def component : Component effects Wasm.Application.Environment Model Msg Output (Html Msg) where
  init environment := { path := environment.path }
  receive _ environment model := .stay { model with path := environment.path }
  update := update
  view := view
  activate _ _ := activation

def router := Route.Router.checked <|
  ((Route.Pattern.route "home" Route.Path.root Route.Query.empty).or
    (Route.Pattern.route "next" (Route.Path.literal "next") Route.Query.empty)).or
  ((Route.Pattern.route "unicode" (Route.Path.literal "café") Route.Query.empty).or
    (Route.Pattern.route "project" (Route.Path.prefix "projects" (Route.Path.capture Route.Scalar.nat))
      (Route.Query.optional "tab" Route.Scalar.text)))

def routes : Wasm.Application.RoutePolicy := .schema router.schema

def application : Browser.Application.Description Wasm.Application.Environment
    (ComponentState Wasm.Application.Environment Model) Msg Output where
  host := "#wasm-effects-root"
  props := fun environment => {
    path := environment.path
    year := environment.year
    month := environment.month
    day := environment.day
  }
  routes := routes
  presentation _ := { title := "Generic Wasm effects" }
  keyboardRules state := #[{
    pattern := { keys := #["F8"], editing := some false }
    result := {
      preventDefault := true
      commands := #[.send (.confirmPerson state.state.confirmTarget)]
    }
  }]
  output _
    | .navigate path => #[.navigate path]
    | .configurationBoundary => #[.store "lean-web.configuration-boundary" "ready"]

def settings : Wasm.Application.Settings effects Wasm.Application.Environment Model Msg Output := ({
  component := component
  interpreter := Wasm.EffectInterpreter.sum Wasm.Browser.interpreter Wasm.Browser.Events.interpreter
  application := application
  props := id
  maxOutputsPerFrame := 1030
} : Wasm.Application.Settings effects Wasm.Application.Environment Model Msg Output).withRouter router
  fun environment route => { environment with path := (router.build route).toOption.getD environment.path }

end Web.Integration.WasmEffectsFixture
