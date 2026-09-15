import Syntax.Tree
import Syntax.Html
import Wasm.TreeApplication
import Wasm.Browser

namespace Web.Integration.WasmRetentionFixture

open Web.Runtime
open scoped Web.Syntax

structure Model where
  count : Nat := 0
  visible : Bool := true
  received : List String := []

structure Editor where
  label : String := "A"
  received : String := ""

inductive Msg where
  | tick | toggle
  | completed (value : String)

inductive EditorMsg where
  | rename | remove | finished
  | completed (value : String)

private def binding (callback : Bool) (captured : String) : Html.EventBinding EditorMsg := {
  eventType := .click
  handle := fun _ => none
  immediate := if callback then .callback fun _ => some {
      operation := .writeClipboard captured
      success := fun _ => some (.completed captured)
      failure := fun _ message => some (.completed ("error:" ++ message))
    }
    else .rules [{
      operation := .writeClipboard (.literal captured)
      success := fun _ => some (.completed captured)
      failure := fun _ message => some (.completed ("error:" ++ message))
    }]
}

def editor : Component Wasm.Browser.effects Bool Editor EditorMsg String (Html EditorMsg) where
  init _ := {}
  receive _ _ state := .stay state
  activate _ _ := .single (.start ⟨"resident"⟩ {task := do
    let _ ← Wasm.Browser.sleep 600000
    pure .finished})
  update _ state
    | .finished => .stay state
    | .remove => {state, outputs := ["remove"], plan := .single (.start ⟨"forbidden"⟩ {task := do
        let _ ← Wasm.Browser.sleep 1
        pure .finished})}
    | .rename => .stay { state with label := "B" }
    | .completed value => { state := {state with received := value}, outputs := [value] }
  view callback state := html! section [id := "editor"] {
    button [id := "copy", type := "button", event (binding callback state.label)] { "Copy" },
    button [id := "copy-remove", type := "button", event ({binding callback state.label with handle := fun _ => some EditorMsg.remove})] { "Copy and remove" },
    button [id := "rename", type := "button", on click := fun _ => some EditorMsg.rename] { "Rename" },
    output [id := "label"] { {state.label} },
    output [id := "received"] { {state.received} },
    {Html.foreign {identity := "retained", adapter := "fixture.retained", host := ⟨.html, "div"⟩}
      (.typed Codec.string Codec.string state.label (fun value => some (.completed ("foreign:" ++ state.label ++ ":" ++ value))))}
  }

component_family! Editors where
  app where
    effects := Wasm.Browser.effects
    props := Bool
    state := Model
    messages := Msg
    outputs := Unit
    init := fun _ => {}
    receive := fun _ _ state => .stay state
    update := fun _ state message => .stay <| match message with
      | .tick => {state with count := state.count + 1}
      | .toggle => {state with visible := !state.visible}
      | .completed value => if value == "remove" then {state with visible := false}
        else {state with received := state.received ++ [value]}
    view := fun callback state => html! main {
      button [id := "tick", type := "button", on click := fun _ => some Msg.tick] { "Tick" },
      button [id := "toggle", type := "button", on click := fun _ => some Msg.toggle] { "Toggle" },
      output [id := "count"] { {toString state.count} },
      output [id := "outputs"] { {String.intercalate "|" state.received} },
      {if state.visible then Editors.child "editor" "stable" .editor callback Msg.completed else html! fragment {}}
    }
  editor := editor

def settings : Wasm.TreeApplication.Settings Editors.family Wasm.Browser.effects .app where
  program := Editors.program.memoizeProps .editor
  interpreter := Wasm.Browser.interpreter
  maxRetainedViews := 4
  maxCapturedBindings := 4
  application := {
    host := "#app", props := fun _ => false
    presentation := fun _ => {title := "Retained browser actions"}
  }

def callbackSettings : Wasm.TreeApplication.Settings Editors.family Wasm.Browser.effects .app :=
  {settings with application := {settings.application with props := fun _ => true}}

end Web.Integration.WasmRetentionFixture
