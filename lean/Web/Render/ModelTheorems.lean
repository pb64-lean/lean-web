import Render.Model

namespace Web.Render

theorem server_ignores_activation (component : Component effects Props State Msg Output (Html Msg))
    (activate : Props → State → Plan effects Msg) (props : Props) (options : Options) :
    initialHtml { component with activate := activate } props options = initialHtml component props options := rfl

theorem restoration_skips_initialization (component : Component effects Props State Msg Output View)
    (init : Props → State) (restore : Props → Snapshot → Except Error State) (props : Props) (snapshot : Snapshot) :
    startup { component with init := init } restore (.restore props snapshot) =
      (restore props snapshot).map (fun state => ⟨props, state⟩) := rfl

theorem initialization_uses_supplied_data (component : Component effects Props State Msg Output View)
    (restore : Props → Snapshot → Except Error State) (props : Props) :
    startup component restore (.initialize props) = .ok (component.initialState props) := rfl

theorem changed_identity_rejected (expected : Identity) (value : Envelope Initial Snapshot)
    (different : value.identity ≠ expected) :
    value.validateIdentity expected = .error { kind := .schemaMismatch } := by
  simp only [Envelope.validateIdentity, beq_iff_eq, different, ↓reduceIte]

end Web.Render
