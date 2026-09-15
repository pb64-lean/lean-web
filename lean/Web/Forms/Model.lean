import Forms.Types

namespace Web.Forms

def EditingState.acceptDraft (state : EditingState) (snapshot : Snapshot)
    (forceEdit : Bool := false) : EditingState :=
  if forceEdit || snapshot.draft != state.snapshot.draft then
    { state with snapshot, editRevision := state.editRevision + 1, pending := none }
  else { state with snapshot }

def EditingState.finishComposition (policy : Policy) (state : EditingState) : EditingState :=
  let next := { state with snapshot := { state.snapshot with composition := .inactive }, pending := none }
  match state.pending with
  | some replacement =>
    if policy.reconciliation == .external && replacement.basedOn == state.editRevision then
      { next with snapshot := { replacement.snapshot with composition := .inactive } }
    else next
  | none => next

def EditingState.observe (policy : Policy) (state : EditingState)
    (observation : Observation) : EditingState :=
  if observation.serial ≤ state.lastObservation then state
  else
    let next := { state with lastObservation := observation.serial }
    match observation.kind with
    | .intent => next
    | .edit => next.acceptDraft observation.snapshot true
    | .change => next.acceptDraft observation.snapshot
    | .compositionStart =>
      { next with snapshot := { next.snapshot with
        selection := observation.snapshot.selection
        domSelection := observation.snapshot.domSelection
        composition := .active } }
    | .compositionEnd =>
      let final := { next with
        snapshot := observation.snapshot
        pending := if observation.snapshot.draft != next.snapshot.draft then none else next.pending }
      final.finishComposition policy
    | .selection =>
      { next with snapshot := { next.snapshot with
        selection := observation.snapshot.selection
        domSelection := observation.snapshot.domSelection } }
    | .reset =>
      { next.acceptDraft { observation.snapshot with composition := .inactive } with pending := none }
    | .hydrateAdopt => next.acceptDraft observation.snapshot
    | .blur =>
      if next.snapshot.composition == .uncertain then next.finishComposition policy else next

def EditingState.replace (policy : Policy) (state : EditingState)
    (replacement : Replacement) : EditingState :=
  if replacement.revision ≤ state.externalRevision then state
  else
    let next := { state with externalRevision := replacement.revision, pending := none }
    if replacement.basedOn != state.editRevision then next
    else if state.snapshot.composition != .inactive && policy.composition == .defer then
      { next with pending := some replacement }
    else { next with snapshot := { replacement.snapshot with composition := .inactive } }

def EditingState.adopt (policy : Policy) (state : EditingState) (identity : String)
    (controls : List ControlObservation) : EditingState :=
  controls.foldl (fun state control =>
    if control.owner.isNone && control.identity == identity then state.observe policy control.observation
    else state) state

def reduce (policy : Policy) (state : EditingState) : Input → EditingState
  | .observe observation => state.observe policy observation
  | .replace replacement => state.replace policy replacement

namespace Field

def init (validate : Draft → Except Error Value) (snapshot : Snapshot) : Field Value Error :=
  ⟨{ snapshot }, snapshot.draft, validate snapshot.draft, false, false⟩

def revalidate (validate : Draft → Except Error Value) (field : Field Value Error) : Field Value Error :=
  { field with validation := validate field.editing.snapshot.draft }

def update (validate : Draft → Except Error Value) (policy : Policy)
    (field : Field Value Error) (input : Input) : Field Value Error :=
  let editing := reduce policy field.editing input
  let touched := field.touched || match input with
    | .observe observation =>
      observation.serial > field.editing.lastObservation &&
        (observation.kind == .edit || observation.kind == .change || observation.kind == .blur)
    | .replace _ => false
  { field with
    editing
    validation := validate editing.snapshot.draft
    touched
    dirty := editing.snapshot.draft != field.baseline }

def receive (validate : Draft → Except Error Value) (policy : Policy)
    (field : Field Value Error) (replacement : Option Replacement := none) : Field Value Error :=
  match replacement with
  | none => field.revalidate validate
  | some replacement => field.update validate policy (.replace replacement)

def submit (validate : Draft → Except Error Value) (field : Field Value Error) :
    Field Value Error × Option Value :=
  let next := { field.revalidate validate with touched := true }
  (next, match next.validation with | .ok value => some value | .error _ => none)

def adopt (validate : Draft → Except Error Value) (policy : Policy)
    (field : Field Value Error) (identity : String) (controls : List ControlObservation) : Field Value Error :=
  controls.foldl (fun field control =>
    if control.owner.isNone && control.identity == identity then field.update validate policy (.observe control.observation)
    else field) field

end Field

namespace EditableList

def request (movement : Movement) (composition : CompositionPolicy)
    (state : EditableList Key) (keys : List Key) : EditableList Key :=
  if movement == .fallback && composition == .defer && !state.composing.isEmpty then
    { state with requestedOrder := some keys }
  else { state with
    renderedOrder := keys
    requestedOrder := none
    composing := if movement == .fallback && composition == .replace then [] else state.composing }

def setComposition [BEq Key] (state : EditableList Key) (key : Key) (active : Bool) : EditableList Key :=
  let composing := if active then
      if state.composing.contains key then state.composing else state.composing ++ [key]
    else state.composing.filter (· != key)
  if composing.isEmpty then
    { state with composing, renderedOrder := state.requestedOrder.getD state.renderedOrder, requestedOrder := none }
  else { state with composing }

end EditableList

end Web.Forms
