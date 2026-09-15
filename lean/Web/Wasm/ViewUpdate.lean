import Codec.Types
import Std.Data.TreeMap.Basic

namespace Web.Wasm.ViewUpdate

open Codec

inductive Segment where
  | field (name : String)
  | index (value : Nat)
  deriving BEq, DecidableEq, Repr

structure Change where
  path : List Segment
  value : Value

private def uniqueFields (fields : List (String × Value)) : Bool := Id.run do
  let mut seen : Std.TreeMap String Unit := {}
  for (name, _) in fields do
    if seen.contains name then return false
    seen := seen.insert name ()
  return true

private def collect (path : List Segment) (before after : Value) (changes : List Change) : List Change :=
  let replace := fun _ : Unit => ⟨path.reverse, after⟩ :: changes
  match before, after with
  | .null, .null => changes
  | .bool left, .bool right => if left == right then changes else replace ()
  | .number left, .number right | .string left, .string right =>
      if left == right then changes else replace ()
  | .array left, .array right =>
      if left.length != right.length then replace () else
      ((left.zip right.attach).foldl (init := (0, changes)) fun (index, changes) (old, next) =>
        (index + 1, collect (.index index :: path) old next.val changes)).2
  | .object left, .object right =>
      if left.map Prod.fst != right.map Prod.fst || !uniqueFields right then replace () else
      (left.zip right.attach).foldl (init := changes) fun changes (old, next) =>
        collect (.field next.val.1 :: path) old.2 next.val.2 changes
  | _, _ => replace ()
termination_by sizeOf after
decreasing_by
  all_goals
    simp_wf
    have bound := List.sizeOf_lt_of_mem next.property
    first
    | omega
    | rcases next with ⟨⟨name, value⟩, member⟩
      simp_all only [Prod.mk.sizeOf_spec]
      omega

def between (before after : Value) : List Change := (collect [] before after []).reverse

def encode (baseGeneration : Nat) (changes : List Change) : Value :=
  .object [
    ("kind", .string "viewPatch"),
    ("baseGeneration", .string (toString baseGeneration)),
    ("changes", .array (changes.map fun change => .object [
      ("path", .array (change.path.map fun segment => match segment with
        | .field name => .string name
        | .index value => .number (toString value))),
      ("value", change.value)]))]

end Web.Wasm.ViewUpdate
