import Render.Page
import Css.Css

namespace Web.Integration.WasmEffectsFixture

open Web.Css

def styles : Stylesheet := [
  rule ((ClassName.named "geometry").selector) [width (px 120), height (px 30)],
  rule ((ClassName.named "wide").selector) [width (px 240)]
]

def page : Web.Render.Document :=
  Web.Render.Document.application "Generic Wasm effects" "wasm-effects-root"

end Web.Integration.WasmEffectsFixture
