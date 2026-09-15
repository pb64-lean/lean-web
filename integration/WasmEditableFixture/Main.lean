import Forms.Controls
import Syntax.Html
import Syntax.Tree
import Wasm.Browser
import Wasm.TreeApplication

namespace Web.Integration.WasmEditableFixture

open Web.Runtime
open scoped Web.Syntax

private def policy : Forms.Policy := {reconciliation := .external}

private def contents (snapshot : Forms.Snapshot) : String := match snapshot.draft with
  | .text value | .markup value => value
  | _ => ""

private def initial (rich : Bool) : Forms.Snapshot := {
  draft := if rich then .markup "<strong>rich</strong> start" else .text "\nplain  start\nsecond\n"
  capabilities := {draft := if rich then .markup else .text, selection := false}
}

structure Editor where
  editing : Forms.EditingState
  adopted : Bool := false

private def editor (rich : Bool) : Component Wasm.Browser.effects Nat Editor Forms.Input Unit (Html Forms.Input) where
  init _ := {editing := {snapshot := initial rich}}
  receive old revision state := .stay <| if old == revision then state else
    let snapshot : Forms.Snapshot := {
      draft := if rich then .markup "<em>reset 🦀</em>" else .text "reset 🦀"
      capabilities := (initial rich).capabilities
      domSelection := some {
        anchor := {path := if rich then [0, 0] else [0], offset := 2}
        focus := {path := if rich then [0, 0] else [0], offset := 2}
      }
    }
    {state with editing := state.editing.replace policy {
      revision, basedOn := state.editing.editRevision, snapshot}}
  update _ state input := .stay {
    state with
    editing := Forms.reduce policy state.editing input
    adopted := state.adopted || match input with
      | .observe observation => observation.kind == .hydrateAdopt
      | _ => false
  }
  view _ state :=
    let name := if rich then "rich" else "plain"
    let binding : Html.ControlBinding Forms.Input := {
      identity := name, state := state.editing, policy, handle := some
    }
    let attributes : List Html.Attribute := [
      .text ⟨none, "id"⟩ (some name), .text ⟨none, "role"⟩ (some "textbox"),
      .text ⟨none, "aria-label"⟩ (some name)]
    .fragment [
      if rich then Forms.editableMarkup binding .deliberatelyTrusted attributes
        else Forms.editableText binding attributes,
      html! output [id := name ++ "-value"] { {contents state.editing.snapshot} },
      html! output [id := name ++ "-adopted"] { {if state.adopted then "yes" else "no"} },
      html! output [id := name ++ "-composition"] {
        {if state.editing.snapshot.composition == .inactive then "inactive" else "active"} },
      html! output [id := name ++ "-pending"] { {if state.editing.pending.isSome then "yes" else "no"} },
      html! output [id := name ++ "-revision"] { {toString state.editing.externalRevision} }]

structure Model where
  ticks : Nat := 0
  revision : Nat := 0
  submitted : String := ""
  childOwners : Bool := false

inductive Msg where
  | tick
  | replace
  | form (input : Forms.FormInput)
  | child

component_family! App where
  app where
    effects := Wasm.Browser.effects
    props := Unit
    state := Model
    messages := Msg
    outputs := Unit
    init := fun _ => {}
    receive := fun _ _ state => .stay state
    update := fun _ state message => .stay <| match message with
      | .tick => {state with ticks := state.ticks + 1}
      | .replace => {state with revision := state.revision + 1}
      | .form (.submit submission) => {state with
          submitted := String.intercalate "|" (submission.controls.map fun control =>
            control.identity ++ ":" ++ contents control.observation.snapshot)
          childOwners := submission.controls.length == 2 && submission.controls.all (·.owner.isSome)}
      | _ => state
    view := fun _ state => html! main {
      h1 { "Native editable surfaces" },
      button [id := "tick", type := "button", on click := fun _ => some Msg.tick] { "Unrelated update" },
      button [id := "replace", type := "button", on click := fun _ => some Msg.replace] { "Replace contents" },
      output [id := "ticks"] { {toString state.ticks} },
      output [id := "submitted"] { {state.submitted} },
      output [id := "owners"] { {if state.childOwners then "children" else "none"} },
      {TreeView.form {identity := "editors", handle := Msg.form}
        [.text ⟨none, "id"⟩ (some "editors")]
        [App.child "editor" "plain" .plain state.revision (fun _ => .child),
          App.child "editor" "rich" .rich state.revision (fun _ => .child),
          html! button [id := "submit", type := "submit"] { "Submit" },
          html! button [id := "reset", type := "reset"] { "Reset" }]}
    }
  plain := editor false
  rich := editor true

def hydration : Wasm.TreeHydration.Settings App.family .app where
  identity := {
    build := "wasm-editable-fixture", runtimeAbi := 1, schema := 1,
    root := "app", template := "editable", viewFormat := 4
  }
  propsCodec := Codec.unit
  components
    | .app => {Snapshot := Unit, codec := Codec.unit, snapshot := fun _ => (), restore := fun _ _ => .ok {}}
    | .plain => {
        Snapshot := Unit
        codec := Codec.unit
        snapshot := fun _ => ()
        restore := fun _ _ => .ok {editing := {snapshot := initial false}}
      }
    | .rich => {
        Snapshot := Unit
        codec := Codec.unit
        snapshot := fun _ => ()
        restore := fun _ _ => .ok {editing := {snapshot := initial true}}
      }

def serverRuntime : Except String (TreeRuntime App.family Wasm.Browser.effects) := do
  let (runtime, _) ← TreeRuntime.initialize App.program 64 103 100 .app () |>.mapError reprStr
  pure runtime

def settings : Wasm.TreeApplication.Settings App.family Wasm.Browser.effects .app where
  program := App.program
  interpreter := Wasm.Browser.interpreter
  hydration := some hydration
  application := {host := "#app", props := fun _ => (), presentation := fun _ => {title := "Native editable surfaces"}}

end Web.Integration.WasmEditableFixture
