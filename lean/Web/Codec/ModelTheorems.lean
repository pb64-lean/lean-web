import Codec.Model
import Std.Data.String.ToInt

namespace Web.Codec

theorem unit_roundtrip : Lawful unit := by
  intro value
  cases value
  rfl

theorem bool_roundtrip : Lawful bool := by
  intro value
  rfl

theorem string_roundtrip : Lawful string := by
  intro value
  rfl

theorem natString_roundtrip : Lawful natString := by
  intro value
  simp [natString, toString, Nat.toNat?_repr]

theorem intString_roundtrip : Lawful intString := by
  intro value
  simp [intString, toString, Int.toInt?_repr]

theorem tagged_roundtrip (tag : String) (codec : Codec α) (lawful : Lawful codec) :
    Lawful (tagged tag codec) := by
  intro value
  simp [tagged, lawful value, Except.mapError]

theorem nat_roundtrip : Lawful nat := tagged_roundtrip "$nat" natString natString_roundtrip

theorem int_roundtrip : Lawful int := tagged_roundtrip "$int" intString intString_roundtrip

theorem schema_roundtrip (schema : Schema α) (lawful : Lawful schema.codec) :
    Lawful schema.envelope := by
  intro value
  simp [Schema.envelope, objectFields, requiredField, string, natString, toString,
    Nat.toNat?_repr, lawful value, Except.mapError, bind, Except.bind, pure, Except.pure]

theorem option_roundtrip (codec : Codec α) (lawful : Lawful codec) :
    Lawful (option codec) := by
  intro value
  cases value with
  | none => rfl
  | some value => simp [option, lawful value, Except.mapError, Except.map]

theorem pair_roundtrip (left : Codec α) (right : Codec β)
    (leftLawful : Lawful left) (rightLawful : Lawful right) :
    Lawful (pair left right) := by
  intro value
  simp [pair, leftLawful value.1, rightLawful value.2, Except.mapError,
    bind, Except.bind, pure, Except.pure]

theorem list_roundtrip (codec : Codec α) (lawful : Lawful codec) :
    Lawful (list codec) := by
  have valuesRoundtrip (values : List α) (index : Nat) :
      Internal.decodeList codec index (values.map codec.encode) = .ok values := by
    induction values generalizing index with
    | nil => rfl
    | cons value rest ih =>
      simp [Internal.decodeList, lawful value, ih, Except.mapError,
        bind, Except.bind, pure, Except.pure]
  intro values
  exact valuesRoundtrip values 0

theorem sum_roundtrip (left : Codec α) (right : Codec β)
    (leftLawful : Lawful left) (rightLawful : Lawful right) :
    Lawful (sum left right) := by
  intro value
  cases value with
  | inl value => simp [sum, leftLawful value, Except.mapError, Except.map]
  | inr value => simp [sum, rightLawful value, Except.mapError, Except.map]

theorem transform_roundtrip (codec : Codec α) (encode : β → α)
    (decode : α → Except Error β) (lawful : Lawful codec)
    (inverse : ∀ value, decode (encode value) = .ok value) :
    Lawful (transform codec encode decode) := by
  intro value
  simp [transform, lawful (encode value), Except.bind, inverse value]

theorem refined_roundtrip (codec : Codec α) (predicate : α → Prop)
    [DecidablePred predicate] (reason : String) (lawful : Lawful codec) :
    Lawful (refined codec predicate reason) := by
  intro value
  cases value with
  | mk value valid => simp [refined, lawful value, valid, bind, Except.bind, pure, Except.pure]

theorem refined_decode_valid (codec : Codec α) (predicate : α → Prop)
    [DecidablePred predicate] (reason : String) (input : Value)
    (value : { value : α // predicate value })
    (accepted : (refined codec predicate reason).decode input = .ok value) :
    codec.decode input = .ok value.val := by
  simp only [refined] at accepted
  cases decoded : codec.decode input with
  | error error => simp [decoded, bind, Except.bind] at accepted
  | ok actual =>
    simp only [decoded, bind, Except.bind] at accepted
    split at accepted
    · cases accepted
      rfl
    · cases accepted

end Web.Codec
