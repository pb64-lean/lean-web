import Html.Map

namespace Web.Html

theorem raw_is_opaque (boundary : Raw.Boundary) :
    (interpret (Msg := Msg) (.raw boundary)).textContent = "" := by
  simp only [interpret, Tree.textContent]

theorem map_raw (f : α → β) (boundary : Raw.Boundary) :
    map f (.raw boundary) = .raw boundary := by
  simp only [map]

end Web.Html
