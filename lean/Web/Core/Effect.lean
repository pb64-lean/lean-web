import Init

namespace Web

structure EffectSig where
  Operation : Type
  Result : Operation → Type
  Error : Operation → Type

def EffectSig.empty : EffectSig where
  Operation := Empty
  Result op := nomatch op
  Error op := nomatch op

def EffectSig.sum (left right : EffectSig) : EffectSig where
  Operation := Sum left.Operation right.Operation
  Result
    | .inl op => left.Result op
    | .inr op => right.Result op
  Error
    | .inl op => left.Error op
    | .inr op => right.Error op

abbrev EffectSig.Outcome (effects : EffectSig) (op : effects.Operation) :=
  Except (effects.Error op) (effects.Result op)

abbrev EffectSig.Handler (effects : EffectSig) :=
  (op : effects.Operation) → effects.Outcome op

end Web
