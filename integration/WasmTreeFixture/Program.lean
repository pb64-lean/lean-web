import Forms.Controls
import Syntax.Tree
import Syntax.Html
import Wasm.Browser
import Wasm.TreeApplication

namespace Web.WasmTreeFixture

open Web.Runtime
open scoped Web.Syntax

structure Model where
  keys : List String := ["a", "b"]
  submitted : String := ""
  timerOutputs : Nat := 0

structure Editor where
  editing : Forms.EditingState
  ticks : Nat := 0
  activated : String := "waiting"
  widgetVersion : Nat := 0
  failure : Option String := none

inductive Msg where
  | reverse
  | remove
  | restore
  | addFailed
  | form (input : Forms.FormInput)
  | timer

inductive EditorMsg where
  | edit (input : Forms.Input)
  | tick (value : String)
  | breakWidget

private def htmlAttr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
private def element (tag : String) (attributes : List Html.Attribute) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, tag⟩ attributes [] [] children
private def button (id label : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [htmlAttr "id" id, htmlAttr "type" "button"] []
    [{ eventType := .click, handle := fun _ => some message }] [.text label]

private def text (snapshot : Forms.Snapshot) : String := match snapshot.draft with
  | .text value => value
  | _ => ""

def editor : Component Wasm.Browser.effects String Editor EditorMsg Unit (Html EditorMsg) where
  init key := { editing := { snapshot := { draft := .text key } } }
  receive _ _ state := .stay state
  activate _ state := .single (.start ⟨"timer"⟩ {
    task := do
      let _ ← Wasm.Browser.sleep 500
      pure (.tick (text state.editing.snapshot))
  })
  update _ state message := match message with
    | .edit input => .stay { state with editing := Forms.reduce {} state.editing input }
    | .tick value => { state := { state with ticks := state.ticks + 1, activated := value }, outputs := [()] }
    | .breakWidget => .stay { state with widgetVersion := state.widgetVersion + 1 }
  view key state := if let some error := state.failure then
    .element ⟨.html, "p"⟩ [htmlAttr "id" ("failure-" ++ key)] [] [] [.text error]
    else .element ⟨.html, "section"⟩ [htmlAttr "data-editor" key] [] [] [
    Forms.textInput {
      identity := "value", state := state.editing, handle := fun input => some (.edit input)
    } [htmlAttr "id" ("input-" ++ key), htmlAttr "value" key],
    .element ⟨.html, "output"⟩ [htmlAttr "id" ("draft-" ++ key)] [] [] [.text (text state.editing.snapshot)],
    .element ⟨.html, "output"⟩ [htmlAttr "id" ("ticks-" ++ key)] [] [] [.text (toString state.ticks)],
    .element ⟨.html, "output"⟩ [htmlAttr "id" ("activated-" ++ key)] [] [] [.text state.activated],
    .element ⟨.html, "button"⟩ [htmlAttr "id" ("break-" ++ key), htmlAttr "type" "button"] []
      [{ eventType := .click, handle := fun _ => some .breakWidget }] [.text "Fail widget"],
    .foreign { identity := "widget", adapter := "fixture.widget", host := ⟨.html, "div"⟩ }
      (.withProps (Codec.pair Codec.string Codec.natString) (key, state.widgetVersion))
  ]

component_family! Editors where
  app where
    effects := Wasm.Browser.effects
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
      | .addFailed => { state with keys := state.keys ++ ["bad"] }
      | .timer => { state with timerOutputs := state.timerOutputs + 1 }
      | .form (.submit submission) => { state with
          submitted := String.intercalate "|" (submission.controls.map fun control => text control.observation.snapshot) }
      | .form _ => state
    view := fun _ state => html! fragment {
      h1 [id := "title"] { "Independent component editors" },
      {button "reverse" "Reverse" .reverse},
      {button "remove" "Remove A" .remove},
      {button "restore" "Restore A" .restore},
      {button "add-failed" "Mount failing editor" .addFailed},
      a [id := "rejected-route", href := "/blocked", attr "data-web-route" := ""] { "Rejected navigation" },
      output [id := "submitted"] { {state.submitted} },
      output [id := "timers"] { {toString state.timerOutputs} },
      {TreeView.form { identity := "editors", handle := Msg.form } [htmlAttr "id" "editors"]
        (List.append (state.keys.map fun key => Editors.child "editors" key .editor key (fun _ => Msg.timer))
          [html! button [id := "submit", type := "submit"] { "Save" },
           html! button [id := "reset", type := "reset"] { "Reset" }])}
    }
  editor := editor

abbrev family := Editors.family

def program := Editors.program.withErrorBoundary .editor fun _ state error =>
  .stay { state with failure := some (reprStr error) }

def hydration : Wasm.TreeHydration.Settings family .app where
  identity := {
    build := "wasm-tree-fixture", runtimeAbi := 1, schema := 1,
    root := "app", template := "editors", viewFormat := 4
  }
  propsCodec := Codec.unit
  components
    | .app => Wasm.TreeHydration.ComponentCodec.ofCodec <|
        Codec.transform (Codec.pair (Codec.list Codec.string) (Codec.pair Codec.string Codec.natString))
          (fun state : Model => (state.keys, state.submitted, state.timerOutputs))
          (fun (keys, submitted, timerOutputs) => .ok { keys, submitted, timerOutputs })
    | .editor => {
        Snapshot := String × Nat × Nat × Option String
        codec := Codec.pair Codec.string (Codec.pair Codec.natString
          (Codec.pair Codec.natString (Codec.option Codec.string)))
        snapshot := fun state => (text state.editing.snapshot, state.ticks, state.widgetVersion, state.failure)
        restore := fun _ (value, ticks, widgetVersion, failure) =>
          .ok { editing := { snapshot := { draft := .text value } }, ticks, widgetVersion, failure }
      }

def serverRuntime : Except String (TreeRuntime family Wasm.Browser.effects) := do
  let (runtime, _) ← TreeRuntime.initialize program 64 55 100 Editors.Kind.app () |>.mapError reprStr
  let some child := runtime.tree.children.head? | throw "The editor fixture has no children"
  let next := (runtime.enqueue {
    kind := Editors.Kind.editor
    target := child.reference
    value := .message (.edit (.observe { serial := 1, kind := .edit, snapshot := { draft := .text "server A" } }))
  }).stepInactive program 64
  match next.progress with
  | .committed => pure next.runtime
  | progress => throw (reprStr progress)

def settings : Wasm.TreeApplication.Settings family Wasm.Browser.effects .app where
  program := program
  interpreter := Wasm.Browser.interpreter
  hydration := some hydration
  resolveProps := fun environment =>
    if environment.path == "/blocked" then .error "The requested editor cannot be loaded" else .ok ()
  application := {
    host := "#app"
    props := fun _ => ()
    presentation := fun _ => { title := "Wasm component trees" }
  }

end Web.WasmTreeFixture
