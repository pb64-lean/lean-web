import Render.Page

namespace Web.Integration.WasmForeignFixture

def page : Web.Render.Document :=
  Web.Render.Document.application "Typed foreign boundary" "foreign-root"

end Web.Integration.WasmForeignFixture
