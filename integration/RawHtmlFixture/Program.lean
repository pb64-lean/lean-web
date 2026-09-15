import Browser.IR
import Render.Page

namespace Web.Integration.RawHtmlFixture

structure Model where
  value : String
  count : Nat := 0

inductive Msg where
  | replace (value : String)
  | increment

def initialText : String := "</script><img src=x onerror=alert(1)>"
def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
def view (state : Model) : Html Msg :=
  .located ⟨"RawHtmlFixture/Program.lean", 16, 1⟩ <|
  .element ⟨.html, "section"⟩ [] [] [] [
    .element ⟨.html, "p"⟩ [attr "data-literal" ""] [] [] [.text state.value],
    .raw {
      identity := "article", attributes := [attr "data-article" ""],
      source := .sanitize "article" state.value, server := .render },
    .raw {
      identity := "trusted", attributes := [attr "data-trusted" ""],
      source := .deliberatelyTrusted "<em>Trusted formatting</em><form><input value=\"opaque\"></form>",
      server := .render },
    .element ⟨.html, "button"⟩ [attr "type" "button", attr "data-increment" ""] []
      [{ eventType := .click, handle := fun _ => some .increment }] [.text (toString state.count)]]

def component : Component EffectSig.empty String Model Msg Empty (Html Msg) where
  init value := ⟨value, 0⟩
  activate _ _ := .empty
  receive _ value state := .stay { state with value }
  update _ state message := .stay <| match message with
    | .replace value => { state with value }
    | .increment => { state with count := state.count + 1 }
  view _ := view

def appInit (value : String) := component.initialState value
def appView (state : ComponentState String Model) := view state.state
def appViewIR (state : ComponentState String Model) := IR.lower (appView state)
def appPatch (before after : ComponentState String Model) :=
  (IR.diffFuel 128 (appView before).interpret (appView after).interpret).pack
def appActivate (state : ComponentState String Model) := component.activate state.props state.state
def appUpdate (state : ComponentState String Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState String Model) (value : String) := component.transition state (.props value)
def appRestore (_props snapshot : String) : Except String (ComponentState String Model) := .ok (appInit snapshot)
def replaceMessage (value : String) : Msg := .replace value
def modelValue (state : ComponentState String Model) := state.state.value

def identity (rootId : String) : Render.Identity :=
  ⟨"raw-fixture", 1, 1, 1, rootId, "raw-v1", Browser.browserViewFormat⟩
def decodeEnvelope (text rootId : String) := Render.Envelope.decode (identity rootId) Codec.string Codec.string text
def renderParts (rootId : String) (options : Render.Options := {}) : Except String (String × String) := do
  let html := appView (appInit initialText)
  let envelope : Render.Envelope String String := ⟨identity rootId, .initialize initialText, Render.paths html, none⟩
  let rendered ← (Render.root (identity rootId) html options).mapError (·.code)
  let data ← (envelope.encode Codec.string Codec.string).mapError (fun _ => "envelope")
  return (rendered, data)

end Web.Integration.RawHtmlFixture
