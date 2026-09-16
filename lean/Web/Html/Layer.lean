import Html.Map

namespace Web.Html

def renderChildren : Html Msg → List (Html Msg)
  | .element _ _ _ _ children | .fragment children => children
  | .conditional _ active left right => [if active then left else right]
  | .keyed _ children => children.map Prod.snd
  | .component _ content | .located _ content | .control _ content | .form _ content => [content]
  | .text _ | .foreign _ _ | .raw _ => []

theorem renderChildren_size_lt (view : Html Msg) (child : Html Msg)
    (member : child ∈ view.renderChildren) : sizeOf child < sizeOf view := by
  cases view <;> simp_all [renderChildren]
  all_goals
    first
    | omega
    | have bound := List.sizeOf_lt_of_mem member
      omega
    | split <;> omega
    | obtain ⟨key, inside⟩ := member
      have bound := List.sizeOf_lt_of_mem inside
      simp only [Prod.mk.sizeOf_spec] at bound
      omega


def mapLayer (f : α → β) (children : List (Html β)) : Html α → Html β
  | .text value => .text value
  | .element name attributes properties events _ =>
      .element name attributes properties (events.map (EventBinding.map f)) children
  | .fragment _ => .fragment children
  | .conditional identity active left right =>
      let content := children.headD (.text "")
      .conditional identity active (if active then content else left.map f)
        (if active then right.map f else content)
  | .keyed identity original => .keyed identity ((original.map Prod.fst).zip children)
  | .component boundary _ => .component boundary (children.headD (.text ""))
  | .located source _ => .located source (children.headD (.text ""))
  | .control binding _ => .control (binding.map f) (children.headD (.text ""))
  | .form binding _ => .form (binding.map f) (children.headD (.text ""))
  | .foreign boundary binding => .foreign boundary (binding.map f)
  | .raw boundary => .raw boundary

private def emptyHost : Html Msg → Html Msg
  | .element name _ _ _ _ => .element name [] [] [] []
  | _ => .text ""

def validateLayer (view : Html Msg) : List ValidationError :=
  let shallow : Html Msg := match view with
    | .element name attributes properties events _ => .element name attributes properties events []
    | .fragment _ => .fragment []
    | .conditional identity active _ _ => .conditional identity active (.text "") (.text "")
    | .keyed identity children => .keyed identity (children.map fun (key, _) => (key, .text ""))
    | .component boundary _ => .component boundary (.text "")
    | .located source _ => .located source (.text "")
    | .control binding content => .control binding (emptyHost content)
    | .form binding content => .form binding (emptyHost content)
    | other => other
  shallow.validate

end Web.Html
