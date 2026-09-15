import WasmEditableFixture.Main
import Render.Native.Raw

namespace Web.Integration.WasmEditableFixture

def page : Render.Document := {
  title := "Native editable surfaces"
  metadata := [.viewport]
  head := [.styles]
  body := [match serverRuntime >>= hydration.body with
    | .ok body => body
    | .error message => .html (.text message), .entry]
}

end Web.Integration.WasmEditableFixture

def main (arguments : List String) : IO Unit := do
  let [output] := arguments | throw (IO.userError "Expected output path")
  let content ← IO.ofExcept <| Web.Render.Document.renderTemplate
    Web.Integration.WasmEditableFixture.page (Web.Render.Native.options {}) |>.mapError reprStr
  IO.FS.writeFile output content
