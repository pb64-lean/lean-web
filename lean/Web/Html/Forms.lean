import Forms.Types

namespace Web.Html

structure ControlBinding (Msg : Type) where
  identity : String
  state : Forms.EditingState
  policy : Forms.Policy := {}
  handle : Forms.Input → Option Msg

def ControlBinding.map (f : α → β) (binding : ControlBinding α) : ControlBinding β :=
  { binding with handle := fun input => (binding.handle input).map f }

structure FormBinding (Msg : Type) where
  identity : String
  mode : Forms.SubmissionMode := .native
  handle : Forms.FormInput → Option Msg

def FormBinding.map (f : α → β) (binding : FormBinding α) : FormBinding β :=
  { binding with handle := fun input => (binding.handle input).map f }

end Web.Html
