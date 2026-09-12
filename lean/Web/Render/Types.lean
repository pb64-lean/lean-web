import Html.Model

namespace Web.Render

structure Diagnostic where
  code : String
  path : List String := []
  source : Option Html.SourceLocation := none
  deriving DecidableEq, Repr

structure Options where
  maxDepth : Nat := 128
  maxBytes : Nat := 8388608

structure Context where
  parent : Html.ElementName := ⟨.html, "div"⟩
  ancestors : List String := []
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
  deriving Repr

end Web.Render
