import Render.Page
import Browser.Html
import Forms.Controls
import Remote.Remote
import Route.Route

namespace Web.Integration.FullStackFixture

abbrev Input := { count : Nat // count ≤ 1000 }

def endpoint : Remote.Endpoint Input Nat String := {
  path := "/api/increment"
  method := .post
  request := ⟨"full-stack.input", 1, Codec.refined Codec.natString (· ≤ 1000) "count-too-large"⟩
  response := ⟨"full-stack.output", 1, Codec.natString⟩
  error := ⟨"full-stack.error", 1, Codec.string⟩
  errorStatuses := [422]
  authentication := .required "increment"
  retry := .keyed 2
  timeoutMs := 5000 }

def pageRouter : Except Route.Error (Route.Router (Nat × Unit)) :=
  Route.Router.compile (Route.Pattern.route "counter" (Route.Path.prefix "counter" (Route.Path.trailingSlash (Route.Path.capture Route.Scalar.nat))) Route.Query.empty)

def pageCount (target : String) : Option Nat :=
  ((pageRouter.bind (·.parse target)).toOption.join).map Prod.fst

def pageHref (count : Nat) : String :=
  (pageRouter.bind (·.build (count, ()))).toOption.getD "/invalid"

structure Model where
  baseline : String
  editing : Forms.EditingState
  activations : Nat := 0
  adoptions : Nat := 0
  sequence : Nat := 0
  result : String := "idle"

inductive Msg where
  | edit (input : Forms.Input)
  | request
  | response (value : Except (Remote.Failure String) Nat)
  | failed
  | activated

def initial (count : Nat) : Model :=
  { baseline := toString count, editing := { snapshot := { draft := .text (toString count) } } }

def draft (state : Model) : String :=
  match state.editing.snapshot.draft with | .text value => value | _ => ""

def errorText : Remote.Failure String → String
  | .status status => "status:" ++ toString status
  | .version _ => "version"
  | .application _ message => "application:" ++ message
  | .decode _ _ => "decode"
  | .transport _ => "transport"
  | _ => "invalid"

def update (_ : Nat) (state : Model) (message : Msg) : Step Remote.effects Model Msg Empty :=
  match message with
  | .edit input => .stay { state with
      editing := Forms.reduce {} state.editing input
      adoptions := state.adoptions + (match input with | .observe value => if value.kind == .hydrateAdopt then 1 else 0 | _ => 0) }
  | .request =>
    match (draft state).toNat? with
    | none => .stay { state with result := "invalid-draft" }
    | some count =>
      if valid : count ≤ 1000 then
        { state := { state with result := "pending", sequence := state.sequence + 1 }
          plan := .single (.start ⟨"request"⟩ (TaskStart.ofTask
            (Remote.call endpoint ⟨count, valid⟩ (some ("call-" ++ toString state.sequence)))
            (fun value => .response (.ok value)) (fun error => .response (.error error))))
          outputs := [] }
      else .stay { state with result := "invalid-draft" }
  | .response (.ok count) => .stay { state with result := "ok:" ++ toString count }
  | .response (.error error) => .stay { state with result := errorText error }
  | .failed => .stay { state with result := "transport" }
  | .activated => .stay { state with activations := state.activations + 1 }

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
def element (name : String) (attrs : List Html.Attribute) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, name⟩ attrs [] [] children

def view (count : Nat) (state : Model) : Html Msg := element "main" [] [
  element "h1" [] [.text ("Native counter " ++ toString count)],
  element "a" [attr "id" "next", attr "href" (pageHref (count + 1))] [.text "Next counter"],
  Forms.textInput { identity := "count", state := state.editing, handle := some ∘ .edit }
    [attr "id" "draft", attr "value" state.baseline],
  element "output" [attr "id" "activations"] [.text (toString state.activations)],
  element "output" [attr "id" "adoptions"] [.text (toString state.adoptions)],
  element "output" [attr "id" "result"] [.text state.result],
  .element ⟨.html, "button"⟩ [attr "id" "request", attr "type" "button"] []
    [{ eventType := .click, handle := fun _ => some .request }] [.text "Request"]]

def component : Component Remote.effects Nat Model Msg Empty (Html Msg) where
  init := initial
  receive _ count _ := .stay (initial count)
  update := update
  view := view
  activate _ _ := .single (.start ⟨"activation"⟩ (TaskStart.ofTask (Task.pure (Except.ok () : Except Unit Unit)) (fun _ => .activated) (fun _ => .failed)))

def identity : Render.Identity := ⟨"full-stack-fixture", 1, 1, 1, "counter", "counter-v1", Browser.browserViewFormat⟩
def appInit (count : Nat) := component.initialState count
def appRestore (count snapshot : Nat) : Except String (ComponentState Nat Model) := .ok ⟨count, initial snapshot⟩
def appView (state : ComponentState Nat Model) := component.view state.props state.state
def appActivate (state : ComponentState Nat Model) := component.activate state.props state.state
def appUpdate (state : ComponentState Nat Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Nat Model) (count : Nat) := component.transition state (.props count)
def decodeEnvelope (text rootId : String) := Render.Envelope.decode { identity with root := rootId } Codec.natString Codec.natString text

def renderBody (count : Nat) : Except String String := do
  let state := component.initialState count
  let view := component.view state.props state.state
  let root ← (Render.root identity view).mapError (fun error => error.code)
  let envelope : Render.Envelope Nat Nat := ⟨identity, .initialize count, Render.paths view, none⟩
  let data ← (Render.inlineEnvelope Codec.natString Codec.natString envelope).mapError (fun _ => "invalid-envelope")
  return root ++ data

end Web.Integration.FullStackFixture
