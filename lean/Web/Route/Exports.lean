import Route.Bridge
import Compiler.Emit

namespace Web.Route

def exports : Array Compiler.JavaScript.Export := #[
  ⟨``routeNavigationKind, "routeNavigationKind", #[]⟩,
  ⟨``routeNavigationMode, "routeNavigationMode", #[]⟩,
  ⟨``routeNavigationTarget, "routeNavigationTarget", #[]⟩,
  ⟨``routeNavigationFragment, "routeNavigationFragment", #[]⟩,
  ⟨``routeNavigationSequence, "routeNavigationSequence", #[]⟩,
  ⟨``routeLocationMake, "routeLocationMake", #[]⟩
]

end Web.Route
