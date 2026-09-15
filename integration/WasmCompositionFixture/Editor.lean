import Forms.Controls
import Syntax.Html
import Syntax.Tree
import Wasm.Browser
import Wasm.TreeHydration

namespace Web.WasmCompositionFixture.Editor

open Web.Runtime
open scoped Web.Syntax

structure Field where
  editing : Forms.EditingState
  ticks : Nat := 0

inductive FieldMsg where
  | edit (input : Forms.Input)
  | tick

def text (snapshot : Forms.Snapshot) : String :=
  match snapshot.draft with | .text value => value | _ => ""

private def htmlAttr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def field : Component Wasm.Browser.effects String Field FieldMsg String (Html FieldMsg) where
  init name := { editing := { snapshot := { draft := .text (name ++ "-initial") } } }
  receive _ _ state := .stay state
  activate _ _ := .single (.start ⟨"mounted"⟩ { task := do
    let _ ← Wasm.Browser.sleep 50
    pure .tick })
  update _ state
    | .edit input =>
        let editing := Forms.reduce {} state.editing input
        { state := { state with editing }, outputs := [text editing.snapshot] }
    | .tick => .stay { state with ticks := state.ticks + 1 }
  view name state := html! div {
    {Forms.textInput { identity := "draft", state := state.editing, handle := some ∘ FieldMsg.edit }
      [htmlAttr "id" (name ++ "-input")]},
    output [id := name ++ "-draft"] { {text state.editing.snapshot} },
    output [id := name ++ "-ticks"] { {toString state.ticks} }
  }

structure Model where
  summary : String := ""
  changes : Nat := 0
  corrupt : Bool := false
  failure : Option String := none

inductive Msg where
  | changed (value : String)
  | fail

component_family! Family where
  editor where
    effects := Wasm.Browser.effects
    props := String
    state := Model
    messages := Msg
    outputs := String
    init := fun _ => {}
    receive := fun _ _ state => .stay state
    update := fun _ state message => match message with
      | .changed value => { state := { state with summary := value, changes := state.changes + 1 }, outputs := [value] }
      | .fail => .stay { state with corrupt := true }
    view := fun name state => html! section [attr "data-editor" := name] {
      h2 { {name} },
      output [id := name ++ "-summary"] { {state.summary} },
      output [id := name ++ "-changes"] { {toString state.changes} },
      {match state.failure with
        | some message => html! p [id := name ++ "-recovered"] { {message} }
        | none => html! fragment {
            button [id := name ++ "-fail", type := "button", on click := fun _ => some Msg.fail] { "Fail editor" },
            {TreeView.fragment ((if state.corrupt then [(), ()] else [()]).map fun _ =>
              Family.child "body" "field" .field name Msg.changed)}
          }}
    }
  field := field

def program := Family.program.withErrorBoundary .editor fun _ state error =>
  .stay { state with failure := some (reprStr error), corrupt := false }

def component := program.asComponent .editor

def codecs : Wasm.TreeHydration.ComponentCodecs Family.family
  | .editor => Wasm.TreeHydration.ComponentCodec.ofCodec <|
      Codec.transform (Codec.pair Codec.string (Codec.pair Codec.natString (Codec.option Codec.string)))
        (fun state : Model => (state.summary, state.changes, state.failure))
        (fun (summary, changes, failure) => .ok { summary, changes, failure })
  | .field => {
      Snapshot := String × Nat
      codec := Codec.pair Codec.string Codec.natString
      snapshot state := (text state.editing.snapshot, state.ticks)
      restore := fun _ (value, ticks) => .ok { editing := { snapshot := { draft := .text value } }, ticks }
    }

end Web.WasmCompositionFixture.Editor
