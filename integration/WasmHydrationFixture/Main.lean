import WasmHydrationFixture.Model
import Wasm.Application

namespace Web.Integration.WasmHydrationFixture

def settings : Wasm.Application.Settings Wasm.Browser.effects String Model Msg Unit where
  component := component
  interpreter := Wasm.Browser.interpreter
  application := {
    host := "#app"
    props := fun _ => "client default"
    presentation := fun _ => { title := "Hydrated editor" }
  }
  initial := fun environment props => hydration.initialize component props environment.bootstrap

end Web.Integration.WasmHydrationFixture
