import Browser.Test.Fixture
import Compiler.CapabilityTypes

namespace Web.Browser.TestFixture

def provider : Compiler.Capability.Provider effects .browser where
  encode := .ok ∘ toString
  success _ text := match text.toNat? with
    | some value => if toString value == text then .ok value else .error "Expected a canonical natural number"
    | none => .error "Expected a natural number"
  failure _ text := .ok text

end Web.Browser.TestFixture
