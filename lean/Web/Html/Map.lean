import Html.Model

namespace Web.Html

def map (f : α → β) : Html α → Html β
  | .text value => .text value
  | .element name attributes properties events children =>
      .element name attributes properties (events.map (EventBinding.map f))
        (children.map (map f))
  | .fragment children => .fragment (children.map (map f))
  | .conditional identity condition whenTrue whenFalse =>
      .conditional identity condition (map f whenTrue) (map f whenFalse)
  | .keyed identity children =>
      .keyed identity (children.map fun child => (child.1, map f child.2))
  | .component boundary content => .component boundary (map f content)
  | .foreign boundary binding => .foreign boundary (binding.map f)
  | .raw boundary => .raw boundary
  | .located source content => .located source (map f content)
  | .control binding content => .control (binding.map f) (map f content)
  | .form binding content => .form (binding.map f) (map f content)
termination_by html => sizeOf html
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

end Web.Html
