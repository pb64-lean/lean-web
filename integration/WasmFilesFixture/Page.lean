import WasmFilesFixture.Main

namespace Web.Integration.WasmFilesFixture

def page : Render.Document := {
  title := "Managed file forms"
  metadata := [.viewport]
  head := [.styles]
  body := [match hydration.body component (.initialize ()) with
    | .ok body => body
    | .error message => .html (.text message), .entry]
}

end Web.Integration.WasmFilesFixture
