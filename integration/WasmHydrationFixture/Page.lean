import WasmHydrationFixture.Model

namespace Web.Integration.WasmHydrationFixture

def page : Render.Document := {
  title := "Hydrated editor"
  metadata := [.viewport]
  head := [.styles]
  body := [match hydration.body component (.restore "initial props" serverSnapshot) with
    | .ok body => body
    | .error message => .html (.text message), .entry]
}

end Web.Integration.WasmHydrationFixture
