namespace Web.Codec

inductive PathPart where
  | field (name : String)
  | index (value : Nat)
  deriving BEq, DecidableEq, Repr

inductive ErrorKind where
  | byteLimit
  | depthLimit
  | collectionLimit
  | nodeLimit
  | stringLimit
  | numberLimit
  | unexpectedToken
  | unexpectedEnd
  | invalidEscape
  | invalidUnicode
  | invalidNumber
  | duplicateField (name : String)
  | missingField (name : String)
  | unknownField (name : String)
  | expected (typeName : String)
  | invalidValue (reason : String)
  | schemaMismatch
  deriving BEq, DecidableEq, Repr

structure Error where
  kind : ErrorKind
  byteOffset : Option Nat := none
  path : List PathPart := []
  deriving BEq, DecidableEq, Repr

def Error.at (part : PathPart) (error : Error) : Error :=
  { error with path := part :: error.path }

structure Limits where
  maxBytes : Nat := 1048576
  maxDepth : Nat := 64
  maxCollection : Nat := 1024
  maxNodes : Nat := 65536
  maxStringBytes : Nat := 262144
  maxNumberBytes : Nat := 128
  deriving BEq, DecidableEq, Repr

inductive Value where
  | null
  | bool (value : Bool)
  | number (decimal : String)
  | string (value : String)
  | array (values : List Value)
  | object (fields : List (String × Value))
  deriving Repr

private def equalValue : Nat → Value → Value → Bool
  | 0, _, _ => false
  | _ + 1, .null, .null => true
  | _ + 1, .bool left, .bool right => left == right
  | _ + 1, .number left, .number right => left == right
  | _ + 1, .string left, .string right => left == right
  | depth + 1, .array left, .array right => left.isEqv right (equalValue depth)
  | depth + 1, .object left, .object right =>
    left.isEqv right fun left right => left.1 == right.1 && equalValue depth left.2 right.2
  | _ + 1, _, _ => false

private def valueDepth : Value → Nat
  | .array values => 1 + (values.map valueDepth).foldl Nat.max 0
  | .object fields => 1 + (fields.map fun field => valueDepth field.2).foldl Nat.max 0
  | _ => 1
termination_by value => sizeOf value
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases field
      simp_all only [Prod.mk.sizeOf_spec]
      omega

instance : BEq Value := ⟨fun left right => equalValue (valueDepth left) left right⟩

inductive Presence (α : Type) where
  | missing
  | null
  | value (value : α)
  deriving BEq, DecidableEq, Repr

end Web.Codec

namespace Web

structure Codec (α : Type) where
  encode : α → Codec.Value
  decode : Codec.Value → Except Codec.Error α

namespace Codec

def Lawful (codec : Codec α) : Prop :=
  ∀ value, codec.decode (codec.encode value) = .ok value

structure Schema (α : Type) where
  name : String
  version : Nat
  codec : Codec α

end Codec

end Web
