import WasmResourcesFixture.Main

namespace Web.Integration.WasmResourcesFixture

def page : Render.Document := {
  title := "Browser resources"
  metadata := [.viewport]
  head := [.styles]
  body := [match serverRuntime >>= hydration.body with
    | .ok body => body
    | .error message => .html (.text message), .entry]
}

end Web.Integration.WasmResourcesFixture
