import Syntax.Html
import Wasm.Application
import Wasm.Route

open scoped Web.Syntax

namespace Web.Integration.WasmRouteFixture

structure Model where
  propsPath : String
  location : Route.Location := ⟨0, "", none⟩
  current : Route.Location := ⟨0, "", none⟩
  changes : Nat := 0
  subscribed : Bool := true
  error : String := ""

inductive Msg where
  | location (value : Route.Location)
  | current (value : Route.Location)
  | push
  | replace
  | clearFragment
  | invalid
  | read
  | stop
  | start
  | completed
  | failed (message : String)

private def task (key : String) (value : Task Route.navigationEffects (Except String Unit)) :
    Plan Route.navigationEffects Msg :=
  .single (.start ⟨key⟩ (TaskStart.ofTask value (fun _ => .completed) Msg.failed))

private def readLocation : Directive Route.navigationEffects Msg :=
  .start ⟨"current"⟩ (TaskStart.ofTask Route.currentLocation Msg.current Msg.failed)

private def subscribe : Directive Route.navigationEffects Msg :=
  .setSubscription ⟨"location"⟩ (Route.locationChanges Msg.location Msg.failed)

def component : Component Route.navigationEffects String Model Msg Empty (Html Msg) where
  init path := { propsPath := path }
  receive _ path state := .stay { state with propsPath := path }
  activate path _ := Plan.append ⟨[subscribe, readLocation]⟩
    (if path == "/projects/0" then
      task "startup-navigation" (Route.navigate .replace "/projects/7?tab=startup" (some "section 🦀"))
    else .empty)
  update _ state
    | .location location => {
        state := { state with location, changes := state.changes + 1 }
        plan := task "commit" (Route.navigationCommitted location.sequence)
      }
    | .current current => .stay { state with current }
    | .push => { state, plan := task "navigate" (Route.navigate .push "/projects/9?tag=one&tag=two" (some "section 🦀")) }
    | .replace => { state, plan := task "navigate" (Route.navigate .replace "/projects/7?tab=replaced" (some "section 🦀")) }
    | .clearFragment => { state, plan := task "navigate" (Route.navigate .replace state.propsPath none) }
    | .invalid => { state, plan := task "navigate" (Route.navigate .push "/outside") }
    | .read => { state, plan := .single readLocation }
    | .stop => { state := { state with subscribed := false }, plan := .single (.removeSubscription ⟨"location"⟩) }
    | .start => { state := { state with subscribed := true }, plan := .single subscribe }
    | .completed => .stay state
    | .failed error => .stay { state with error }
  view _ state := html! main {
    h1 [id := "title", tabindex := "-1"] { "Wasm navigation" },
    output [id := "props-path"] { {state.propsPath} },
    output [id := "target"] { {state.location.target} },
    output [id := "fragment"] { {state.location.fragment.getD "<none>"} },
    output [id := "sequence"] { {toString state.location.sequence} },
    output [id := "current-target"] { {state.current.target} },
    output [id := "current-fragment"] { {state.current.fragment.getD "<none>"} },
    output [id := "changes"] { {toString state.changes} },
    output [id := "subscribed"] { {toString state.subscribed} },
    output [id := "error"] { {state.error} },
    button [id := "push", type := "button", on click := fun _ => some Msg.push] { "Push" },
    button [id := "replace", type := "button", on click := fun _ => some Msg.replace] { "Replace" },
    button [id := "clear-fragment", type := "button", on click := fun _ => some Msg.clearFragment] { "Clear fragment" },
    button [id := "invalid", type := "button", on click := fun _ => some Msg.invalid] { "Invalid route" },
    button [id := "read", type := "button", on click := fun _ => some Msg.read] { "Current location" },
    button [id := "stop", type := "button", on click := fun _ => some Msg.stop] { "Stop subscription" },
    button [id := "start", type := "button", on click := fun _ => some Msg.start] { "Start subscription" },
    a [id := "link", href := "/projects/42#section%20%F0%9F%A6%80", attr "data-web-route" := ""] { "Project link" },
    div [class := "spacer"] {},
    section [id := "section 🦀"] { "Fragment target" },
    div [class := "spacer"] {}
  }

def settings : Wasm.Application.Settings Route.navigationEffects String Model Msg Empty where
  component := component
  interpreter := Wasm.Route.interpreter
  application := {
    host := "#app"
    props := (·.path)
    routes := .patterns #[{ segments := #[] }, { segments := #[.literal "projects", .parameter] }]
    routeFocus := "#title"
    presentation := fun _ => { title := "Wasm navigation" }
  }

end Web.Integration.WasmRouteFixture
