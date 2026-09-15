import WasmTreeFixture.Program

namespace Web.WasmTreeFixture

def page : Render.Document := {
  title := "Wasm component trees"
  metadata := [.viewport]
  head := [.styles]
  body := [match serverRuntime >>= hydration.body with
    | .ok body => body
    | .error message => .html (.text message), .entry]
}

end Web.WasmTreeFixture
