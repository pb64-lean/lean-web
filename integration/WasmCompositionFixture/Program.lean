import WasmCompositionFixture.Editor
import Wasm.TreeApplication

namespace Web.WasmCompositionFixture

open Web.Runtime
open scoped Web.Syntax

abbrev effects := EffectSig.sum EffectSig.empty Wasm.Browser.effects

structure Model where
  keys : List String := ["a", "b"]
  submitted : String := ""
  outputs : Nat := 0

inductive Msg where
  | reverse
  | remove
  | restore
  | edited (value : String)
  | form (input : Forms.FormInput)

component_family! App where
  app where
    effects := effects
    props := Unit
    state := Model
    messages := Msg
    outputs := Unit
    init := fun _ => {}
    receive := fun _ _ state => .stay state
    update := fun _ state message => .stay <| match message with
      | .reverse => { state with keys := state.keys.reverse }
      | .remove => { state with keys := state.keys.filter (· != "a") }
      | .restore => { state with keys := ["a", "b"] }
      | .edited _ => { state with outputs := state.outputs + 1 }
      | .form (.submit submission) => { state with
          submitted := String.intercalate "|" (submission.controls.map fun control => Editor.text control.observation.snapshot) }
      | .form _ => state
    view := fun _ state => html! main {
      h1 { "Reusable composite editors" },
      button [id := "reverse", type := "button", on click := fun _ => some Msg.reverse] { "Reverse" },
      button [id := "remove", type := "button", on click := fun _ => some Msg.remove] { "Remove A" },
      button [id := "restore", type := "button", on click := fun _ => some Msg.restore] { "Restore A" },
      output [id := "submitted"] { {state.submitted} },
      output [id := "outputs"] { {toString state.outputs} },
      {TreeView.form { identity := "editors", handle := Msg.form }
        [.text ⟨none, "id"⟩ (some "editors")]
        (List.append (state.keys.map fun key => App.child "editors" key .editor key Msg.edited)
          [html! button [id := "submit", type := "submit"] { "Save" }])}
    }
  editor from (Editor.component.mapEffects .right)

def program := App.program

def hydration : Wasm.TreeHydration.Settings App.family .app where
  identity := {
    build := "wasm-composition-fixture", runtimeAbi := 1, schema := 1,
    root := "app", template := "composite-editors", viewFormat := 4
  }
  propsCodec := Codec.unit
  components
    | .app => Wasm.TreeHydration.ComponentCodec.ofCodec <|
        Codec.transform (Codec.pair (Codec.list Codec.string) (Codec.pair Codec.string Codec.natString))
          (fun state : Model => (state.keys, state.submitted, state.outputs))
          (fun (keys, submitted, outputs) => .ok { keys, submitted, outputs })
    | .editorKind kind => Editor.codecs.lift App.editor.embedding kind

def serverRuntime : Except String (TreeRuntime App.family effects) := do
  let (runtime, _) ← TreeRuntime.initialize program 64 73 100 .app () |>.mapError reprStr
  pure runtime

def settings : Wasm.TreeApplication.Settings App.family effects .app where
  program := program
  interpreter := .sum .empty Wasm.Browser.interpreter
  hydration := some hydration
  application := {
    host := "#app"
    props := fun _ => ()
    presentation := fun _ => { title := "Composite editors" }
  }

end Web.WasmCompositionFixture
