import Syntax.Tree
import Syntax.Html
import Wasm.Browser
import Wasm.TreeApplication
import Render.Page

namespace Web.WasmIncrementalFixture
open Web.Runtime
open scoped Web.Syntax

inductive Message where
  | reverse
  | removed
  | restored
  | output (value : Nat)

structure Model where
  reversed : Bool := false
  removed : Bool := false
  last : Nat := 0

private def row : Component Wasm.Browser.effects Nat Nat Nat Nat (Html Nat) where
  init _ := 0
  receive _ _ state := .stay state
  update _ state value := { state := state + value, outputs := [state + value] }
  view index state := html! article [attr "data-row" := toString index] {
    h2 { {s!"Item {index}"} },
    p { "A component row with independent local state." },
    output [id := s!"count-{index}"] { {toString state} },
    button [id := s!"increment-{index}", on click := fun _ => some 1] { "Increment" }
  }

component_family! Rows where
  app where
    effects := Wasm.Browser.effects
    props := Nat
    state := Model
    messages := Message
    outputs := Unit
    init := fun _ => {}
    receive := fun _ _ state => .stay state
    update := fun _ state message => .stay <| match message with
      | .reverse => { state with reversed := !state.reversed }
      | .removed => { state with removed := true }
      | .restored => { state with removed := false }
      | .output value => { state with last := value }
    view := fun count state => html! main {
      h1 { "Independent component rows" },
      button [id := "reverse", on click := fun _ => some .reverse] { "Reverse" },
      button [id := "remove", on click := fun _ => some .removed] { "Remove first" },
      button [id := "restore", on click := fun _ => some .restored] { "Restore first" },
      output [id := "last"] { {toString state.last} },
      {TreeView.fragment ((if state.reversed then (List.range count).reverse else List.range count).filterMap
        fun index => if state.removed && index == 0 then none else some
          (Rows.child "rows" (toString index) .row index Message.output))}
    }
  row := row

abbrev family := Rows.family

def program := Rows.program.memoizeProps .row

def settings : Wasm.TreeApplication.Settings family Wasm.Browser.effects .app where
  program := program
  interpreter := Wasm.Browser.interpreter
  maxResourceScopes := 8192
  application := {
    host := "#app"
    props := fun _ => 2000
    presentation := fun _ => { title := "Incremental component rows" }
  }

structure ReferenceSettings where

def ReferenceSettings.toProgram (_ : ReferenceSettings) :=
  let source := settings.toProgram
  { source with runtime := { source.runtime with program := { source.runtime.program with prepare := none } } }

def reference : ReferenceSettings := {}

def page : Render.Document := Render.Document.application "Incremental component rows" "app"

end Web.WasmIncrementalFixture
