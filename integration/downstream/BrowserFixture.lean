import Web

def Downstream.timerTask (milliseconds : Nat) : Web.Task Web.Policy.Timer.effects Unit :=
  Web.Policy.Timer.sleep milliseconds

def Downstream.timerOperation (milliseconds : Nat) : Web.Policy.Timer.Operation := .sleep milliseconds

open scoped Web.Syntax

namespace Downstream

def renderCount (count : Nat) : String :=
  let view : Web.Html Unit := html! span [] {
    "count:", {Web.Html.text (if count == 0 then "zero" else "positive")}
  }
  view.interpret.textContent

def wireCount (count : Int) : String :=
  let schema : Web.Codec.Schema Int := ⟨"downstream-count", 1, Web.Codec.int⟩
  match schema.encode count with
  | .ok text => match schema.decode text with
    | .ok actual => toString actual
    | .error _ => "decode failed"
  | .error _ => "encode failed"

def component : Web.Component Web.EffectSig.empty Unit Unit Unit Empty (Web.Html Unit) where
  init _ := ()
  receive _ _ _ := .stay ()
  update _ _ _ := .stay ()
  view _ _ := html! span [] { "Downstream application" }

def routes : Web.Wasm.Application.RoutePolicy := .patterns #[{ segments := #[] }]

def appInit (props : Unit) := component.initialState props
def appView (state : Web.ComponentState Unit Unit) := component.view state.props state.state
def appActivate (state : Web.ComponentState Unit Unit) := component.activate state.props state.state
def appUpdate (state : Web.ComponentState Unit Unit) (message : Unit) := component.transition state (.message message)
def appReceive (state : Web.ComponentState Unit Unit) (props : Unit) := component.transition state (.props props)

def application : Web.Browser.Application.Description Unit (Web.ComponentState Unit Unit) Unit Empty where
  host := "#app"
  props _ := ()
  route := routes.accepts
  presentation _ := { title := "Downstream application" }

def wasmSettings : Web.Wasm.Application.Settings Web.EffectSig.empty Unit Unit Unit Empty where
  component := component
  interpreter := Web.Wasm.EffectInterpreter.empty
  application := application
  routes := routes

def page : Web.Render.Document :=
  Web.Render.Document.application "Downstream application" "app"

open Web.Css

def styles : Stylesheet := css! {
  rule ((ClassName.named "downstream").selector) {
    display := .grid;
    width := px 240;
    color := rgb 12 34 56;
    backgroundImage := #[Image.asset (.named "icon")]
  }
}

end Downstream
