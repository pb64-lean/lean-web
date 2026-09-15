import WasmCompositionFixture.Program

namespace Web.WasmCompositionFixture

def page : Render.Document := {
  title := "Reusable composite editors"
  metadata := [.viewport]
  head := [.styles]
  body := [match serverRuntime >>= hydration.body with
    | .ok body => body
    | .error message => .html (.text message), .entry]
}

end Web.WasmCompositionFixture
