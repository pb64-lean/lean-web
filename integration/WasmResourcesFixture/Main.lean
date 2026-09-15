import Forms.Controls
import Syntax.Html
import Syntax.Tree
import Wasm.Resources
import Wasm.TreeApplication

namespace Web.Integration.WasmResourcesFixture

open Web.Runtime
open scoped Web.Syntax

structure Model where
  editing : Forms.EditingState := { snapshot := {
    draft := .files [], capabilities := { draft := .files, selection := false } } }
  preview : Option Wasm.Resources.ObjectUrl := none
  download : Option Wasm.Resources.ObjectUrl := none
  status : String := "ready"

inductive Msg where
  | submit (input : Forms.FormInput)
  | generate
  | previewed (url : Wasm.Resources.ObjectUrl)
  | generated (url : Wasm.Resources.ObjectUrl)
  | release
  | released
  | failed (message : String)

private def htmlAttribute (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

private def releaseUrls (urls : List Wasm.Resources.ObjectUrl) :
    Task Wasm.Browser.effects (Except LeanWasm.Browser.HostError Unit) :=
  let task : ExceptT LeanWasm.Browser.HostError (Task Wasm.Browser.effects) Unit := do
    for url in urls do discard <| ExceptT.mk (Wasm.Resources.release url)
  task.run

private def previewFile (file : Forms.File) (previous : Option Wasm.Resources.ObjectUrl) :
    Task Wasm.Browser.effects (Except LeanWasm.Browser.HostError Wasm.Resources.ObjectUrl) :=
  let task : ExceptT LeanWasm.Browser.HostError (Task Wasm.Browser.effects) Wasm.Resources.ObjectUrl := do
    discard <| ExceptT.mk (releaseUrls previous.toList)
    let some handle := file.handle
      | throw {code := .invalidHandle, message := "The selected file has no handle"}
    let contents ← ExceptT.mk (Wasm.Browser.fileRead ⟨handle.slot, handle.generation⟩ 0 (1024 * 1024))
    discard <| ExceptT.mk (Wasm.Browser.fileRelease ⟨handle.slot, handle.generation⟩)
    ExceptT.mk (Wasm.Resources.create contents file.mediaType)
  task.run

private def generateFile (previous : Option Wasm.Resources.ObjectUrl) :
    Task Wasm.Browser.effects (Except LeanWasm.Browser.HostError Wasm.Resources.ObjectUrl) :=
  let task : ExceptT LeanWasm.Browser.HostError (Task Wasm.Browser.effects) Wasm.Resources.ObjectUrl := do
    discard <| ExceptT.mk (releaseUrls previous.toList)
    ExceptT.mk (Wasm.Resources.create "Generated in Lean 🦀\n".toUTF8 "text/plain;charset=utf-8")
  task.run

private def button (id label : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [htmlAttribute "id" id, htmlAttribute "type" "button"] []
    [{eventType := .click, handle := fun _ => some message}] [.text label]

def editor : Component Wasm.Browser.effects Unit Model Msg Unit (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := match message with
    | .submit (.submit submission) =>
      let files := submission.controls.flatMap fun control => match control.observation.snapshot.draft with
        | .files files => files | _ => []
      if let some file := files.head? then
        {state := {state with preview := none, status := "loading"},
          plan := .single (.start ⟨"preview"⟩ (Wasm.Resources.acquire
            (previewFile file state.preview) .previewed (fun error => .failed error.message)))}
      else .stay {state with status := "Choose an image"}
    | .submit _ => .stay state
    | .generate =>
      {state := {state with download := none, status := "generating"},
        plan := .single (.start ⟨"download"⟩ (Wasm.Resources.acquire
          (generateFile state.download) .generated (fun error => .failed error.message)))}
    | .previewed url => .stay {state with preview := some url, status := "previewed"}
    | .generated url => .stay {state with download := some url, status := "generated"}
    | .release =>
      {state := {state with preview := none, download := none},
        plan := .single (.start ⟨"release"⟩ (.ofTask
          (releaseUrls (state.preview.toList ++ state.download.toList))
          (fun _ => .released) (fun error => .failed error.message)))}
    | .released => .stay {state with status := "released"}
    | .failed message => .stay {state with status := "error: " ++ message}
  view _ state := .fragment [
    Forms.form {identity := "image", mode := .intercept, handle := fun input => some (.submit input)}
      [htmlAttribute "id" "upload"] [
        Forms.fileInput {identity := "file", state := state.editing, handle := fun _ => none}
          [htmlAttribute "id" "file", htmlAttribute "name" "image", htmlAttribute "accept" "image/*"],
        .element ⟨.html, "button"⟩ [htmlAttribute "id" "preview", htmlAttribute "type" "submit"] [] [] [.text "Preview"]],
    button "generate" "Generate download" .generate,
    button "release" "Release resources" .release,
    .element ⟨.html, "output"⟩ [htmlAttribute "id" "status"] [] [] [.text state.status],
    match state.preview with
      | none => .fragment []
      | some url => .element ⟨.html, "img"⟩ [htmlAttribute "id" "image", htmlAttribute "alt" "Selected image", url.src] [] [] [],
    match state.download with
      | none => .fragment []
      | some url => .element ⟨.html, "a"⟩ (htmlAttribute "id" "download" :: url.download "generated.txt") [] [] [.text "Download"]]

inductive AppMsg where
  | remove
  | restore
  | child

component_family! App where
  app where
    effects := Wasm.Browser.effects
    props := Unit
    state := Bool
    messages := AppMsg
    outputs := Unit
    init := fun _ => true
    receive := fun _ _ state => .stay state
    update := fun _ state message => .stay <| match message with
      | .remove => false | .restore => true | .child => state
    view := fun _ state => html! main {
      h1 { "Browser resources" },
      button [id := "remove", type := "button", on click := fun _ => some AppMsg.remove] { "Remove editor" },
      button [id := "restore", type := "button", on click := fun _ => some AppMsg.restore] { "Restore editor" },
      {TreeView.fragment (if state then [App.child "editor" "selected" .editor () (fun _ => .child)] else [])}
    }
  editor := editor

def hydration : Wasm.TreeHydration.Settings App.family .app where
  identity := {
    build := "wasm-resources-fixture", runtimeAbi := 1, schema := 1,
    root := "app", template := "resources", viewFormat := 4
  }
  propsCodec := Codec.unit
  components
    | .app => Wasm.TreeHydration.ComponentCodec.ofCodec Codec.bool
    | .editor => {Snapshot := Unit, codec := Codec.unit, snapshot := fun _ => (), restore := fun _ _ => .ok {}}

def serverRuntime : Except String (TreeRuntime App.family Wasm.Browser.effects) := do
  let (runtime, _) ← TreeRuntime.initialize App.program 64 99 100 .app () |>.mapError reprStr
  pure runtime

def settings : Wasm.TreeApplication.Settings App.family Wasm.Browser.effects .app where
  program := App.program
  interpreter := Wasm.Browser.interpreter
  hydration := some hydration
  application := {host := "#app", props := fun _ => (), presentation := fun _ => {title := "Browser resources"}}

end Web.Integration.WasmResourcesFixture
