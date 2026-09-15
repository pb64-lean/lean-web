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

structure EffectMap (source target : EffectSig) where
  operation : source.Operation → target.Operation
  result : (op : source.Operation) → target.Result (operation op) → source.Result op
  error : (op : source.Operation) → target.Error (operation op) → source.Error op

def EffectMap.outcome (mapping : EffectMap source target) (op : source.Operation) :
    target.Outcome (mapping.operation op) → source.Outcome op
  | .ok value => .ok (mapping.result op value)
  | .error value => .error (mapping.error op value)

def EffectMap.identity : EffectMap effects effects := ⟨id, fun _ => id, fun _ => id⟩

def EffectMap.left : EffectMap leftEffects (EffectSig.sum leftEffects rightEffects) :=
  ⟨Sum.inl, fun _ => id, fun _ => id⟩

def EffectMap.right : EffectMap rightEffects (EffectSig.sum leftEffects rightEffects) :=
  ⟨Sum.inr, fun _ => id, fun _ => id⟩

def EffectMap.comp (next : EffectMap middle target) (first : EffectMap source middle) :
    EffectMap source target where
  operation := next.operation ∘ first.operation
  result op := first.result op ∘ next.result (first.operation op)
  error op := first.error op ∘ next.error (first.operation op)

end Web
