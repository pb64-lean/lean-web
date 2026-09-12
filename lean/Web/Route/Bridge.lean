import Route.Navigation

namespace Web.Route

def routeNavigationKind : NavigationOperation → String
  | .current => "current"
  | .changes => "changes"
  | .navigate .. => "navigate"
  | .committed _ => "committed"

def routeNavigationMode : NavigationOperation → String
  | .navigate .replace .. => "replace"
  | _ => "push"

def routeNavigationTarget : NavigationOperation → String
  | .navigate _ target _ => target
  | _ => ""

def routeNavigationFragment : NavigationOperation → Array String
  | .navigate _ _ fragment => fragment.toArray
  | _ => #[]

def routeNavigationSequence : NavigationOperation → Nat
  | .committed sequence => sequence
  | _ => 0

def routeLocationMake (sequence : Nat) (target fragment : String) (hasFragment : Bool) : Location :=
  ⟨sequence, target, if hasFragment then some fragment else none⟩

end Web.Route
