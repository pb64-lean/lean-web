import Policy.Timer
import Compiler.CapabilityTypes

namespace Web.Policy.Timer

def provider : Compiler.Capability.Provider effects .browser where
  encode
    | .sleep milliseconds => .ok (toString milliseconds)
  success _ value := if value == "unit" then .ok () else .error "expected a unit timer outcome"
  failure _ _ := .error "timer operations have no declared failure"

end Web.Policy.Timer
