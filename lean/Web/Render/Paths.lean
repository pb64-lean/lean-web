import Render.Types

namespace Web.Render

def paths (view : Html Msg) (path : List String := []) : List (List String) :=
  match view with
  | .text _ => []
  | .element _ _ _ _ children | .fragment children =>
      (children.attach.mapIdx fun index child => paths child.val (path ++ [toString index])).flatten
  | .conditional identity condition left right =>
      (path ++ ["conditional", identity, if condition then "true" else "false"]) ::
        paths (if condition then left else right) (path ++ ["conditional", identity])
  | .keyed identity children =>
      (path ++ ["keyed", identity]) :: children.flatMap fun child =>
        let childPath := path ++ ["keyed", identity, child.1]
        childPath :: paths child.2 childPath
  | .component boundary child =>
      let childPath := path ++ ["component", boundary.slot, boundary.componentType, boundary.key]
      childPath :: paths child childPath
  | .foreign boundary _ => [path ++ ["foreign", boundary.identity, boundary.adapter]]
  | .raw boundary => [path ++ ["raw", boundary.identity]]
  | .located _ child => paths child path
  | .control binding child => (path ++ ["control", binding.identity]) :: paths child path
  | .form binding child => (path ++ ["form", binding.identity]) :: paths child path
termination_by sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | split <;> decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem child.property
      omega
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

end Web.Render
