import Wasm.Application
import Wasm.Browser
import Wasm.Hydration

namespace Web.Integration.WasmStreamFixture

structure Model where
  count : Nat := 0
  activated : Bool := false

inductive Msg where
  | increment
  | ready

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

private def foreign (identity : String) (mode : Html.ForeignHydration) : Html Msg :=
  .foreign {
    identity := match mode with | .adopt => "adopt" | .replace => "replace"
    adapter := match mode with | .adopt => "fixture.adopt" | .replace => "fixture.replace"
    host := ⟨.html, "div"⟩
    hydration := mode
    attributes := [attr "class" (match mode with | .adopt => "adopt" | .replace => "replace")]
  } (.typed Codec.string Codec.unit identity (fun _ => none))

def component : Component Wasm.Browser.effects String Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  activate _ _ := .single (.start ⟨"activation"⟩ {task := do
    discard <| Wasm.Browser.monotonicNanos
    return .ready})
  update _ state
    | .increment => .stay {state with count := state.count + 1}
    | .ready => .stay {state with activated := true}
  view identity state := .element ⟨.html, "section"⟩ [] [] [] [
    .element ⟨.html, "h2"⟩ [] [] [] [.text identity],
    .element ⟨.html, "button"⟩ [attr "type" "button"] []
      [{eventType := .click, handle := fun _ => some .increment}] [.text "Increment"],
    .element ⟨.html, "output"⟩ [attr "class" "count"] [] [] [.text (toString state.count)],
    .element ⟨.html, "output"⟩ [attr "class" "activated"] [] [] [.text (toString state.activated)],
    foreign identity .adopt, foreign identity .replace]

def hydration (root : String) : Wasm.Hydration.Settings String Model Unit where
  identity := {build := "wasm-stream", runtimeAbi := 1, schema := 1, root, template := "counter", viewFormat := 4}
  rootAttributes := [attr "class" "stream-island", attr "data-web-activation" "eager"]
  propsCodec := Codec.string
  snapshotCodec := Codec.unit
  restore _ _ := .ok {}

def settings : Wasm.Application.Settings Wasm.Browser.effects String Model Msg Empty where
  mount := .islands .eager
  component := component
  interpreter := Wasm.Browser.interpreter
  props := (·.hostId)
  application := {host := ".stream-island", props := fun _ => "", presentation := fun _ => {title := "Stream island"}}
  initial := fun environment props => (hydration environment.hostId).initialize component props environment.bootstrap

def page : Render.Document := {title := "Streaming islands", head := [.styles], body := [.mount {id := "placeholder"}, .entry]}

end Web.Integration.WasmStreamFixture
