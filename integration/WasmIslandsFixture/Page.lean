import WasmIslandsFixture.Main

namespace Web.Integration.WasmIslandsFixture

def page : Render.Document := {
  title := "Shared page"
  metadata := [.viewport]
  head := [.styles]
  body := [.html (.element ⟨.html, "input"⟩ [attr "id" "outside", attr "aria-label" "Outside"] [] [] [])] ++
    ["manual", "eager", "idle"].map (fun root => match (hydration root).body component (.initialize root) with
      | .ok body => body | .error message => .html (.text message)) ++ [.entry]
}

end Web.Integration.WasmIslandsFixture
