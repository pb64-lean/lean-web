import WasmComputationFixture.Work
import Wasm.Application
import Wasm.Browser
import Syntax.Html
import Render.Page

open scoped Web.Syntax

namespace Web.WasmComputationFixture

structure Model where
  count : Nat := 5
  status : String := "ready"

inductive Msg where
  | start (long : Bool)
  | increment
  | cancel
  | cancelled
  | result (value : Except LeanWasm.Browser.HostError Nat)

private def component : Component Wasm.Browser.effects Unit Model Msg Unit (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := match message with
    | .start long => {
      state := {state with status := "running"}
      plan := .single (.start ⟨"work"⟩ {
        task := Msg.result <$> Wasm.Browser.compute work long
        cancelled := some .cancelled
      })
    }
    | .increment => .stay {state with count := state.count + 1}
    | .cancel => {state, plan := .single (.cancel ⟨"work"⟩)}
    | .cancelled => .stay {state with status := "cancelled"}
    | .result (.ok value) => .stay {state with status := toString value}
    | .result (.error error) => .stay {state with status := error.message}
  view _ state := html! main [id := "application"] {
      output [id := "count"] { {toString state.count} },
      output [id := "status"] { {state.status} },
      button [id := "long", on click := fun _ => some (.start true)] {"Long task"},
      button [id := "quick", on click := fun _ => some (.start false)] {"Quick task"},
      button [id := "increment", on click := fun _ => some .increment] {"Increment"},
      button [id := "cancel", on click := fun _ => some .cancel] {"Cancel"}
  }

def settings : Wasm.Application.Settings Wasm.Browser.effects Unit Model Msg Unit where
  component := component
  interpreter := Wasm.Browser.interpreter
  application := {
    host := "#app"
    props := fun _ => ()
    presentation := fun _ => {title := "Isolated computations"}
  }

def page : Render.Document := Render.Document.application "Isolated computations" "app"

end Web.WasmComputationFixture
