import Core.Transition
import Html.Model
import Browser.Application.Model
import Css.Html
import CssFixture.Names

namespace Web.Integration.CssFixture

def view : Html Unit :=
  match card.attribute with
  | .error message => .text message
  | .ok classAttribute => .fragment [
      .text "Styles loaded",
      .element ⟨.html, "div"⟩ [.text ⟨none, "id"⟩ (some "grid")] [] [] [
        .element ⟨.html, "div"⟩ [classAttribute, .text ⟨none, "data-state"⟩ (some "Active")] [] [] [.text "First"],
        .element ⟨.html, "div"⟩ [classAttribute] [] [] [.text "Second"]]]

def component : Component EffectSig.empty Unit Unit Unit Empty (Html Unit) where
  init _ := ()
  receive _ _ _ := .stay ()
  update _ _ _ := .stay ()
  view _ _ := view

def appInit (props : Unit) := component.initialState props
def appView (state : ComponentState Unit Unit) := component.view state.props state.state
def appActivate (state : ComponentState Unit Unit) := component.activate state.props state.state
def appUpdate (state : ComponentState Unit Unit) (message : Unit) := component.transition state (.message message)
def appReceive (state : ComponentState Unit Unit) (props : Unit) := component.transition state (.props props)

def application : Browser.Application.Description Unit (ComponentState Unit Unit) Unit Empty where
  host := "#app"
  props _ := ()
  route _ := true
  presentation _ := { title := "CSS fixture" }

end Web.Integration.CssFixture
