import Render.Page
import Browser.Html

namespace Web.Integration.RenderFixture

structure Input where
  title : String
  message : String
  date : String
  count : Nat
  interactive : Bool

def inputCodec : Codec Input where
  encode value := .object [("title", .string value.title), ("message", .string value.message),
    ("date", .string value.date), ("count", Codec.natString.encode value.count), ("interactive", .bool value.interactive)]
  decode value := do
    let fields ← Codec.objectFields ["title", "message", "date", "count", "interactive"] value
    return ⟨← Codec.requiredField "title" Codec.string fields,
      ← Codec.requiredField "message" Codec.string fields,
      ← Codec.requiredField "date" Codec.string fields,
      ← Codec.requiredField "count" Codec.natString fields,
      ← Codec.requiredField "interactive" Codec.bool fields⟩

def inputSchema : Codec.Schema Input := ⟨"render-fixture.input", 1, inputCodec⟩

structure Model where
  count : Nat
  activations : Nat := 0

inductive Msg where
  | increment
  | activated

abbrev effects : EffectSig := ⟨Unit, fun _ => Unit, fun _ => Unit⟩

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
def element (name : String) (attrs : List Html.Attribute) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, name⟩ attrs [] [] children

def counterView (_ : Nat) (state : Model) : Html Msg := element "section" [] [
  element "output" [attr "id" "count"] [.text (toString state.count)],
  element "output" [attr "id" "activations"] [.text (toString state.activations)],
  .element ⟨.html, "button"⟩ [attr "id" "increment", attr "type" "button"] []
    [{ eventType := .click, handle := fun _ => some .increment }] [.text "Increment"]]

def component : Component effects Nat Model Msg Empty (Html Msg) where
  init count := { count }
  activate _ _ := .single (.start ⟨"activation"⟩ (TaskStart.ofTask (Task.perform (effects := effects) ())
    (fun _ => .activated) (fun _ => .activated)))
  receive _ count _ := .stay { count }
  update _ state message := .stay <| match message with
    | .increment => { state with count := state.count + 1 }
    | .activated => { state with activations := state.activations + 1 }
  view := counterView

def identity : Render.Identity := ⟨"static-fixture", 1, 1, 1, "counter", "counter-v1", Browser.browserViewFormat⟩
def appInit (count : Nat) := component.initialState count
def appRestore (count snapshot : Nat) : Except String (ComponentState Nat Model) := .ok ⟨count, { count := snapshot }⟩
def appView (state : ComponentState Nat Model) := component.view state.props state.state
def appActivate (state : ComponentState Nat Model) := component.activate state.props state.state
def appUpdate (state : ComponentState Nat Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Nat Model) (count : Nat) := component.transition state (.props count)
def decodeEnvelope (text rootId : String) :=
  Render.Envelope.decode { identity with root := rootId } Codec.natString Codec.natString text

def pageView (input : Input) (route : String) : Html Msg := element "main" [] [
  element "h1" [attr "id" "title"] [.text input.title],
  element "p" [attr "id" "message"] [.text input.message],
  element "ul" [attr "id" "nested-list"] [element "li" [] [.text "Parent",
    element "ul" [] [element "li" [] [.text "Child"]]]],
  element "dl" [attr "id" "nested-definitions"] [element "dd" [] [element "dl" [] [
    element "dt" [] [.text "Term"], element "dd" [] [.text "Meaning"]]]],
  element "time" [attr "datetime" input.date] [.text input.date],
  element "p" [attr "id" "route"] [.text route],
  element "nav" [] [element "a" [attr "href" "/"] [.text "Home"],
    element "a" [attr "href" "/guide/"] [.text "Guide"],
    element "a" [attr "href" "/caf%C3%A9/"] [.text "Café"]]]

def renderPage (input : Input) (route : String) : Except String String := do
  let body ← (Render.html (pageView input route)).mapError (fun error => error.code)
  let staticContent ← (Render.staticHtml (element "pre" [attr "id" "static-pre"]
    [.fragment [.text "\nline"]])).mapError (fun error => error.code)
  let body := body ++ staticContent
  let body ← if input.interactive then do
    let state := component.initialState input.count
    let view := component.view state.props state.state
    let root ← (Render.root identity view).mapError (fun error => error.code)
    let envelope : Render.Envelope Nat Nat := ⟨identity, .initialize input.count, Render.paths view, none⟩
    let data ← (Render.inlineEnvelope Codec.natString Codec.natString envelope).mapError (fun _ => "render-envelope")
    pure (body ++ root ++ data)
  else pure body
  (Codec.serialize (.object [("format", .number "1"), ("route", .string route), ("title", .string input.title),
    ("language", .string "en"), ("body", .string body), ("client", .bool input.interactive),
    ("hydrationSchemas", .array (if input.interactive then [identity.hydrationSchema] else []))])).mapError (fun _ => "render-size")

def renderInput (text route : String) : Except String String := do
  let input ← (inputSchema.decode text).mapError (fun _ => "render-input-schema")
  renderPage input route

def renderResults (text route : String) : Array String :=
  match renderInput text route with | .ok value => #[value] | .error error => #["error", error]

end Web.Integration.RenderFixture
