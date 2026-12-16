import Syntax.Html
import Syntax.Tree
import Wasm.Http
import Wasm.TreeApplication

open scoped Web.Syntax

namespace Web.Integration.WasmHttpFixture

private def effects := Http.effects.sum Http.streamingEffects

structure Model where
  result : String := "ready"
  transaction : Option Http.Transaction := none

inductive Msg where
  | run (mode : String)
  | completed (result : String)
  | opened (transaction : Http.Transaction)
  | denied

private def client : Http.Client := { responseByteLimit := 1024 }

private def failure (error : Remote.TransportFailure) : String :=
  match error with
  | .timeout => "timeout"
  | .cancelled => "cancelled"
  | .limit _ | .responseLimit _ => "limit"
  | .network message => "network:" ++ message
  | .policy message => "policy:" ++ message

private def readChunks (transaction : Http.Transaction) : Nat → ByteArray →
    Task Http.streamingEffects (Except Remote.TransportFailure ByteArray)
  | 0, _ => pure (.error (.policy "too many chunks"))
  | remaining + 1, bytes => do
      match ← transaction.read 3 with
      | .error error => pure (.error error)
      | .ok none => pure (.ok bytes)
      | .ok (some chunk) => readChunks transaction remaining (bytes ++ chunk)

private def download : Task effects String := do
  match ← (client.open { method := "GET", url := "/api/chunks" }).right with
  | .error error => pure (failure error)
  | .ok transaction =>
      let head ← transaction.finish.right
      let body ← (readChunks transaction 100 ByteArray.empty).right
      let closed ← transaction.close.right
      let stale ← (transaction.read 3).right
      match head, body, closed, stale with
      | .ok head, .ok body, .ok (), .error _ =>
          pure s!"stream:{head.status}:{String.fromUTF8! body}:closed"
      | _, .error error, _, _ => pure (failure error)
      | _, _, _, _ => pure "invalid stream lifecycle"

private def upload : Task effects String := do
  match ← (client.openStreaming { method := "POST", url := "/api/upload" } (some 6)).right with
  | .error error => pure (failure error)
  | .ok transaction =>
      let first ← (transaction.write "abc".toUTF8).right
      let second ← (transaction.write "def".toUTF8).right
      let head ← transaction.finish.right
      let body ← (readChunks transaction 100 ByteArray.empty).right
      let _ ← transaction.close.right
      match first, second, head, body with
      | .ok (), .ok (), .ok head, .ok bytes => pure s!"upload:{head.status}:{String.fromUTF8! bytes}"
      | .error error, _, _, _ | _, .error error, _, _ | _, _, .error error, _ |
          _, _, _, .error error => pure (failure error)

private def run (mode : String) : Task effects Msg := do
  let result ← if mode == "stream" then download else if mode == "upload" then upload else do
    let settings := if mode == "limit" then { client with responseByteLimit := 2 }
      else if mode == "auth" then { client with authentication := .required "read" }
      else if mode == "auth-timeout" then
        { client with authentication := .required "never", timeoutMs := 20 }
      else if mode == "redirect" then { client with redirect := .manual }
      else client
    if mode == "auth-timeout" then
      match ← (settings.open { method := "GET", url := "/api/auth" }).right with
      | .error error => pure (failure error)
      | .ok transaction => let _ ← transaction.close.right; pure "unexpected open"
    else
      let request : HttpLean.Request := {
        method := if mode == "post" then "POST" else if mode == "custom" then "MiXeD" else "GET"
        url := "/api/" ++ mode
        headers := if mode == "forbidden" then #[("Cookie", "value=blocked")] else #[]
        body := if mode == "post" then "posted".toUTF8 else ByteArray.empty }
      match ← (settings.send request).left with
      | .error error => pure (failure error)
      | .ok response =>
        if response.responseType.filtered then pure s!"filtered:{response.status}"
        else pure s!"response:{response.status}:{String.fromUTF8! response.body}"
  pure (.completed result)

private def view (model : Model) : Html Msg :=
  html! main {
    h1 { "HTTP transactions" },
    {Html.fragment (["stream", "upload", "post", "custom", "forbidden", "auth", "auth-timeout", "limit", "redirect"].map fun mode =>
      html! button [id := mode, type := "button", on click := fun _ => some (.run mode)] {
        {Html.text mode}
      })},
    output [id := "result"] { {Html.text model.result} }
  }

inductive Action where
  | open
  | sibling (transaction : Http.Transaction)
  | owner (transaction : Http.Transaction)

private def perform : Action → Task Http.streamingEffects Msg
  | .open => do
      match ← client.open { method := "GET", url := "/api/chunks" } with
      | .error error => pure (.completed (failure error))
      | .ok transaction =>
        match ← transaction.finish with
        | .error error =>
          let _ ← transaction.close
          pure (.completed (failure error))
        | .ok _ => pure (.opened transaction)
  | .sibling transaction => do
      let read ← transaction.read 1
      let closed ← transaction.close
      match read, closed with
      | .error (.policy _), .error (.policy _) => pure .denied
      | _, _ => pure (.completed "unexpected sibling access")
  | .owner transaction => do
      let body ← readChunks transaction 100 ByteArray.empty
      let closed ← transaction.close
      match body, closed with
      | .ok bytes, .ok () => pure (.completed s!"owner:{String.fromUTF8! bytes}:closed")
      | _, _ => pure (.completed "owner lost transaction")

def participant : Component effects Action Unit Msg Msg (Html Msg) where
  init _ := ()
  receive _ _ _ := .stay ()
  update action _ message := match message with
    | .run _ => { state := (), plan := .single (.start ⟨"access"⟩ {
        task := (perform action).right, resources := .component }) }
    | other => { state := (), outputs := [other] }
  view action _ :=
    let id := match action with | .open => "open" | .sibling _ => "sibling" | .owner _ => "owner"
    html! button [id := id, type := "button", on click := fun _ => some (.run id)] { {id} }

component_family! App where
  app where
    effects := effects
    props := Unit
    state := Model
    messages := Msg
    outputs := Empty
    init := fun _ => {}
    receive := fun _ _ model => .stay model
    update := fun _ model message => match message with
      | .completed result => .stay { result }
      | .opened transaction => .stay { result := "opened", transaction := some transaction }
      | .denied => .stay { model with result := "sibling denied" }
      | .run mode => {
          state := { model with result := "pending" }
          plan := .single (.start ⟨"http"⟩ { task := run mode }) }
    view := fun _ model => .fragment [
      .html (view model),
      App.child "access" "owner" .participant ((model.transaction.map Action.owner).getD .open) id,
      .fragment (model.transaction.toList.map fun transaction =>
        App.child "access" "sibling" .participant (.sibling transaction) id)]
  participant := participant

def settings : Wasm.TreeApplication.Settings App.family effects .app where
  program := App.program
  interpreter := Wasm.Http.interpreter.sum Wasm.Http.streamingInterpreter
  application := {
    host := "#app"
    props _ := ()
    presentation _ := { title := "HTTP transactions" }
  }

end Web.Integration.WasmHttpFixture
