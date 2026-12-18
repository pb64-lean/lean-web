import Html.Model
import Codec.Types

namespace Web.Render

structure Diagnostic where
  code : String
  path : List String := []
  source : Option Html.SourceLocation := none
  deriving DecidableEq, Repr

structure Options where
  maxDepth : Nat := 128
  maxBytes : Nat := 8388608
  foreignHtml : Html.ForeignBoundary → Codec.Value → Except String (Option (Html Empty)) :=
    fun _ _ => .ok none
  rawHtml : Html.Raw.Boundary → Except String (Html Empty) :=
    fun _ => .error "A server HTML fragment parser is not configured"

structure Context where
  parent : Html.ElementName := ⟨.html, "div"⟩
  ancestors : List (Html.Namespace × String) := []
  parentAttributes : List Html.Attribute := []
  path : List String := []
  source : Option Html.SourceLocation := none

structure Identity where
  build : String
  runtimeAbi : Nat
  protocol : Nat := 1
  schema : Nat
  root : String
  template : String
  viewFormat : Nat
  deriving DecidableEq, Repr

inductive Payload (Initial Snapshot : Type) where
  | initialize (initial : Initial)
  | restore (initial : Initial) (snapshot : Snapshot)
  deriving Repr

structure Envelope (Initial Snapshot : Type) where
  identity : Identity
  payload : Payload Initial Snapshot
  paths : List (List String) := []
  bindings : Option Codec.Value := none
  deriving Repr

end Web.Render
