import Forms.Controls
import Wasm.Application
import Wasm.Browser
import Wasm.Hydration

namespace Web.Integration.WasmFilesFixture

structure Model where
  editing : Forms.EditingState := { snapshot := {
    draft := .files [], capabilities := { draft := .files, selection := false } } }
  names : String := ""
  contents : String := ""
  error : String := ""

inductive Msg where
  | submit (input : Forms.FormInput)
  | completed (names contents : String)
  | failed (message : String)
  | clear

private def readFile (handle : LeanWasm.Browser.Handle) :
    Task Wasm.Browser.effects (Except LeanWasm.Browser.HostError ByteArray) :=
  let task : ExceptT LeanWasm.Browser.HostError (Task Wasm.Browser.effects) ByteArray := do
    let first ← ExceptT.mk (Wasm.Browser.fileRead handle 0 2)
    let rest ← ExceptT.mk (Wasm.Browser.fileRead handle 2 4096)
    let _ ← ExceptT.mk (Wasm.Browser.fileRelease handle)
    return first ++ rest
  task.run

private def readFiles (files : List Forms.File) : Task Wasm.Browser.effects Msg := do
  let mut contents := []
  for file in files do
    let some fileHandle := file.handle | return .failed "The file has no browser handle"
    match ← readFile ⟨fileHandle.slot, fileHandle.generation⟩ with
    | .error error => return .failed error.message
    | .ok bytes =>
      let some value := String.fromUTF8? bytes | return .failed "Expected UTF-8 text"
      contents := contents ++ [value]
  return .completed (String.intercalate "|" (files.map (·.name))) (String.intercalate "|" contents)

private def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

private def output (id text : String) : Html Msg :=
  .element ⟨.html, "output"⟩ [attr "id" id] [] [] [.text text]

def component : Component Wasm.Browser.effects Unit Model Msg Unit (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := match message with
    | .submit (.submit submission) =>
      let editing := state.editing.adopt {} "attachments" submission.controls
      let files := submission.controls.flatMap fun control => match control.observation.snapshot.draft with
        | .files files => files | _ => []
      { state := { state with editing, error := "" }, plan := .single (.start ⟨"read"⟩ { task := readFiles files }) }
    | .submit _ => .stay state
    | .completed names contents => .stay { state with names, contents }
    | .failed error => .stay { state with error }
    | .clear =>
      let editing := state.editing.replace {} {
        snapshot := { state.editing.snapshot with draft := .files [] }
        basedOn := state.editing.editRevision, revision := state.editing.externalRevision + 1 }
      .stay { state with editing }
  view _ state := .fragment [
    output "ready" "ready",
    Forms.form { identity := "upload", mode := .intercept, handle := fun input => some (.submit input) }
      [attr "id" "upload"] [
        Forms.fileInput { identity := "attachments", state := state.editing, handle := fun _ => none }
          [attr "id" "files", attr "name" "attachments", .boolean ⟨none, "multiple"⟩ true],
        .element ⟨.html, "button"⟩ [attr "id" "submit", attr "type" "submit"] [] [] [.text "Read files"]],
    .element ⟨.html, "button"⟩ [attr "id" "clear", attr "type" "button"] []
      [{ eventType := .click, handle := fun _ => some .clear }] [.text "Clear files"],
    output "names" state.names, output "contents" state.contents, output "error" state.error]

def hydration : Wasm.Hydration.Settings Unit Model Unit := {
  identity := {
    build := "wasm-files-fixture"
    runtimeAbi := 1
    schema := 1
    root := "app"
    template := "files"
    viewFormat := 4
  }
  propsCodec := Codec.unit
  snapshotCodec := Codec.unit
  restore := fun _ _ => .ok {}
}

def settings : Wasm.Application.Settings Wasm.Browser.effects Unit Model Msg Unit where
  component := component
  interpreter := Wasm.Browser.interpreter
  initial := fun environment props => hydration.initialize component props environment.bootstrap
  application := {
    host := "#app", props := fun _ => (),
    presentation := fun _ => { title := "Managed file forms" } }

end Web.Integration.WasmFilesFixture
