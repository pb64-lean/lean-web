import Forms.Model

namespace Web.Examples.Counter

def validateStep : Forms.Draft → Except String Nat
  | .text text => match text.toNat? with
    | some value => if 1 ≤ value && value ≤ 1000 then .ok value
      else .error "step must be between 1 and 1000"
    | none => .error "step must be between 1 and 1000"
  | _ => .error "step must be between 1 and 1000"

structure Model where
  count : Int := 0
  step : Nat := 1
  stepField : Forms.Field Nat String := Forms.Field.init validateStep { draft := .text "1" }
  error : String := ""
  trace : List String := ["Initialized: Count 0; step 1"]
  hostReady : Bool := false
  conformance : Bool := false
  deriving Repr

inductive Msg where
  | increment | decrement | reset
  | editStep (input : Forms.Input)
  | hostReady
  | failed (error : String)
  deriving Repr

def Model.summary (model : Model) : String := s!"Count {model.count}; step {model.step}"

def Model.canStep (model : Model) : Bool := model.stepField.validation.isOk

def Model.errorMessage (model : Model) : String :=
  match model.stepField.validation with
  | .error message => if model.stepField.touched then message else model.error
  | .ok _ => model.error

private def changed (before after : Model) (action : String) : Model :=
  { after with trace := (s!"{action}: {after.summary}" :: before.trace).take 20 }

def reduce (model : Model) : Msg → Model
  | .increment => if model.canStep then changed model { model with count := model.count + model.step } "Increase" else model
  | .decrement => if model.canStep then changed model { model with count := model.count - model.step } "Decrease" else model
  | .reset => changed model { model with count := 0 } "Reset"
  | .editStep input =>
    let field := model.stepField.update validateStep {} input
    let next := { model with stepField := field }
    match field.validation with
    | .ok value => if value == model.step then next else changed model { next with step := value } "Step"
    | .error _ => next
  | .hostReady => { model with hostReady := true }
  | .failed error => { model with error }

end Web.Examples.Counter
