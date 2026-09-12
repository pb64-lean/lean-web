import RenderFixture.Program
import Compiler.CapabilityTypes

namespace Web.Integration.RenderFixture

private def decodeUnit (text : String) : Except String Unit :=
  if text == "null" then .ok () else .error "Expected null activation outcome"

def provider : Compiler.Capability.Provider effects .browser where
  encode _ := .ok "null"
  success _ := decodeUnit
  failure _ := decodeUnit

end Web.Integration.RenderFixture
