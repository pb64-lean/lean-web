import Html.Types

namespace Web.Html.Immediate

theorem map_preserves_operation (request : Request α) (f : α → β) :
    (request.map f).operation = request.operation := rfl

theorem map_typed_outcome (action : Action Value Error)
    (outcome : Except (Failure Error) Value → Option α) (f : α → β) :
    (Request.make action outcome).map f =
      Request.make action (fun result => (outcome result).map f) := rfl

theorem map_comp (request : Request α) (f : α → β) (g : β → γ) :
    (request.map f).map g = request.map (g ∘ f) := by
  cases request
  simp only [Request.map, Option.map_map]

end Web.Html.Immediate

namespace Web.Html

theorem map_immediate (binding : EventBinding α) (f : α → β) (payload : binding.eventType.Payload) :
    (binding.map f).immediate payload = (binding.immediate payload).map (Immediate.Request.map f) := rfl

end Web.Html
