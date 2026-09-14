import Counter.View
import Wasm.Browser
import LeanWasm.Conformance

namespace Web.Examples.Counter

private def checkHost : Task Wasm.Browser.effects Msg := do
  match ← Wasm.Browser.monotonicNanos with
  | .error error => pure (.failed error.message)
  | .ok _ =>
    match ← Wasm.Browser.domQuery "#application" with
    | .error error => pure (.failed error.message)
    | .ok none => pure (.failed "The application did not mount")
    | .ok (some _) => pure .hostReady

def component : Component Wasm.Browser.effects Wasm.Application.Environment Model Msg Unit (Html Msg) where
  init _ := { conformance := LeanWasm.Conformance.run.passed }
  receive _ _ model := .stay model
  update _ model message := .stay (reduce model message)
  view := view
  activate _ _ := .single (.start ⟨"host-check"⟩ { task := checkHost })

end Web.Examples.Counter
