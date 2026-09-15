import Forms.Controls
import Wasm.Application
import Wasm.Browser
import Wasm.Hydration

namespace Web.Integration.WasmIslandsFixture

structure Model where
  editing : Forms.EditingState := {snapshot := {draft := .text "server"}}
  count : Nat := 0
  activated : Bool := false

inductive Msg where
  | input (value : Forms.Input)
  | increment
  | ready

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def component : Component Wasm.Browser.effects String Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  activate _ _ := .single (.start ⟨"activation"⟩ {
    task := do
      discard <| Wasm.Browser.monotonicNanos
      return .ready
  })
  update _ state
    | .input value => .stay {state with editing := Forms.reduce {} state.editing value}
    | .increment => .stay {state with count := state.count + 1}
    | .ready => .stay {state with activated := true}
  view identity state := .element ⟨.html, "section"⟩ [] [] [] [
    .element ⟨.html, "h2"⟩ [] [] [] [.text identity],
    Forms.textInput {identity := "draft", state := state.editing, handle := some ∘ Msg.input}
      [attr "aria-label" "Draft", attr "type" "text"],
    .element ⟨.html, "button"⟩ [attr "type" "button"] []
      [{eventType := .click, handle := fun _ => some .increment}] [.text "Increment"],
    .element ⟨.html, "output"⟩ [attr "class" "count"] [] [] [.text (toString state.count)],
    .element ⟨.html, "output"⟩ [attr "class" "draft"] [] [] [.text <| match state.editing.snapshot.draft with
      | .text text => text | _ => ""],
    .element ⟨.html, "output"⟩ [attr "class" "activated"] [] [] [.text (toString state.activated)]]

def hydration (root : String) : Wasm.Hydration.Settings String Model Unit where
  identity := {build := "wasm-islands", runtimeAbi := 1, schema := 1, root, template := "editor", viewFormat := 4}
  rootAttributes := [attr "class" "lean-island", attr "data-web-activation" root]
  propsCodec := Codec.string
  snapshotCodec := Codec.unit
  restore _ _ := .ok {}

def settings : Wasm.Application.Settings Wasm.Browser.effects String Model Msg Empty where
  mount := .islands .manual
  component := component
  interpreter := Wasm.Browser.interpreter
  props := (·.hostId)
  application := {
    host := ".lean-island", props := fun _ => "", presentation := fun _ => {title := "Island title"}
    keyboardRules := fun _ => #[{pattern := {keys := #["F2"]}, result := {commands := #[.send .increment]}}]
  }
  initial := fun environment props => (hydration environment.hostId).initialize component props environment.bootstrap

end Web.Integration.WasmIslandsFixture
