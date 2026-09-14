import Counter.App
import Wasm.Application

namespace Web.Examples.Counter

def routes : Web.Wasm.Application.RoutePolicy := .patterns #[
  { segments := #[] },
  { segments := #[.literal "examples", .literal "counter"] }
]

def application : Browser.Application.Description Wasm.Application.Environment
    (ComponentState Wasm.Application.Environment Model) Msg Unit where
  host := "#app"
  props environment := { toEnvironment := environment }
  route := routes.accepts
  presentation _ := { title := "Lean/Wasm runtime lab" }

def settings : Web.Wasm.Application.Settings Web.Wasm.Browser.effects
    Wasm.Application.Environment Model Msg Unit where
  component := component
  application := application
  interpreter := Web.Wasm.Browser.interpreter
  props := id
  routes := routes

end Web.Examples.Counter
