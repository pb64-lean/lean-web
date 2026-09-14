import Render.Page

namespace Web.Examples.Counter

def page : Web.Render.Document :=
  Web.Render.Document.application "Lean/Wasm runtime lab" "app" [.colorScheme .dark, .themeColor "#07110f"]

end Web.Examples.Counter
