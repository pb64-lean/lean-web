import Forms.Types
import Html.Raw

namespace Web.Html

def inputKind (attributes : List Attribute) (properties : List Property) : Forms.DraftCapability :=
  let typeAttr := attributes.findSome? fun
    | .text ⟨none, name⟩ value => if name.toLower == "type" then value else none
    | _ => none
  let type := properties.foldl (fun current property => match property with
    | .customText "type" value => value
    | .customBoolean "type" _ | .customInteger "type" _ => "text"
    | _ => current) (typeAttr.getD "text")
  match type.toLower with
  | "file" => .files
  | "checkbox" | "radio" => .checked
  | _ => .text

inductive ControlSurface where
  | native
  | plainEditable
  | richEditable (policy : Raw.Policy)
  deriving DecidableEq, Repr

def ControlSurface.validHost (surface : ControlSurface) (host : ElementName) : Bool :=
  match surface with
  | .native => host.space.isHtml && ["input", "textarea", "select"].contains host.localName
  | .plainEditable => Raw.validHost host
  | .richEditable policy => Raw.validHost host && match policy with
    | .deliberatelyTrusted => true
    | .sanitize name => !name.isEmpty

def ControlSurface.toValue : ControlSurface → Web.Codec.Value
  | .native => .object [("kind", .string "native")]
  | .plainEditable => .object [("kind", .string "plain")]
  | .richEditable policy => .object [("kind", .string "rich"), ("policy", match policy with
      | .deliberatelyTrusted => .object [("mode", .string "trusted")]
      | .sanitize name => .object [("mode", .string "sanitize"), ("sanitizer", .string name)])]

structure ControlBinding (Msg : Type) where
  identity : String
  state : Forms.EditingState
  policy : Forms.Policy := {}
  handle : Forms.Input → Option Msg
  surface : ControlSurface := .native

def ControlBinding.map (f : α → β) (binding : ControlBinding α) : ControlBinding β :=
  { binding with handle := fun input => (binding.handle input).map f }

structure FormBinding (Msg : Type) where
  identity : String
  mode : Forms.SubmissionMode := .native
  handle : Forms.FormInput → Option Msg
  descendants : Bool := false

def FormBinding.map (f : α → β) (binding : FormBinding α) : FormBinding β :=
  { binding with handle := fun input => (binding.handle input).map f }

end Web.Html
