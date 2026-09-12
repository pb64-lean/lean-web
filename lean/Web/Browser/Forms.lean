import Html.Model

namespace Web.Browser

def formsSnapshot (kind value : String) (checked : Bool) (options : Array String)
    (hasSelection : Bool) (start stop : Nat) (direction composition capability : String)
    (canSelect : Bool) : Forms.Snapshot :=
  let draft := match kind with
    | "checked" => Forms.Draft.checked checked
    | "options" => .options options.toList
    | _ => .text value
  let direction := match direction with
    | "forward" => Forms.SelectionDirection.forward
    | "backward" => .backward
    | _ => .none
  let composition := match composition with
    | "active" => Forms.Composition.active
    | "uncertain" => .uncertain
    | _ => .inactive
  let capability := match capability with
    | "native" => Forms.DraftCapability.native
    | "checked" => .checked
    | "options" => .options
    | "files" => .files
    | _ => .text
  ⟨draft, if hasSelection then some ⟨⟨start⟩, ⟨stop⟩, direction⟩ else none, composition, ⟨capability, canSelect⟩⟩

def formsObservation (serial : Nat) (kind : String) (snapshot : Forms.Snapshot)
    (inputType data : String) (hasData : Bool) : Forms.Observation :=
  let kind := match kind with
    | "intent" => Forms.ObservationKind.intent
    | "compositionStart" => .compositionStart
    | "compositionEnd" => .compositionEnd
    | "selection" => .selection
    | "change" => .change
    | "reset" => .reset
    | "hydrateAdopt" => .hydrateAdopt
    | "blur" => .blur
    | _ => .edit
  ⟨serial, kind, snapshot, inputType, if hasData then some data else none⟩

def formsControlObservation (identity : String) (observation : Forms.Observation) : Forms.ControlObservation :=
  ⟨identity, observation⟩

def formsSubmitter (identity name value action method enctype target : String)
    (noValidate : Bool) : Forms.Submitter :=
  ⟨identity, name, value, action, method, enctype, target, noValidate⟩

def formsFormInput (kind : String) (controls : Array Forms.ControlObservation)
    (submitters : Array Forms.Submitter) : Forms.FormInput :=
  match kind with
  | "reset" => .reset controls.toList
  | "hydrateAdopt" => .hydrateAdopt controls.toList
  | _ => .submit ⟨controls.toList, submitters[0]?⟩

def controlState : Html Msg → Forms.EditingState
  | .control binding _ => binding.state
  | _ => { snapshot := {} }

def controlCompositionPolicy : Html Msg → String
  | .control binding _ => if binding.policy.composition == .replace then "replace" else "defer"
  | _ => "defer"

def controlReconciliation : Html Msg → String
  | .control binding _ => if binding.policy.reconciliation == .external then "external" else "user"
  | _ => "user"

def controlMessages (view : Html Msg) (observation : Forms.Observation) : Array Msg :=
  match view with
  | .control binding _ => (binding.handle (.observe observation)).toArray
  | _ => #[]

def formMode : Html Msg → String
  | .form binding _ => if binding.mode == .intercept then "intercept" else "native"
  | _ => "native"

def formMessages (view : Html Msg) (input : Forms.FormInput) : Array Msg :=
  match view with
  | .form binding _ => (binding.handle input).toArray
  | _ => #[]

def editingSnapshot (state : Forms.EditingState) : Forms.Snapshot := state.snapshot
def editingSerial (state : Forms.EditingState) : Nat := state.lastObservation
def editingRevision (state : Forms.EditingState) : Nat := state.editRevision
def editingExternalRevision (state : Forms.EditingState) : Nat := state.externalRevision
def snapshotKind (snapshot : Forms.Snapshot) : String := match snapshot.draft with
  | .text _ => "text"
  | .checked _ => "checked"
  | .options _ => "options"
def snapshotText (snapshot : Forms.Snapshot) : String := match snapshot.draft with
  | .text value => value
  | _ => ""
def snapshotChecked (snapshot : Forms.Snapshot) : Bool := match snapshot.draft with
  | .checked value => value
  | _ => false
def snapshotOptions (snapshot : Forms.Snapshot) : Array String := match snapshot.draft with
  | .options values => values.toArray
  | _ => #[]
def snapshotComposition (snapshot : Forms.Snapshot) : String := match snapshot.composition with
  | .inactive => "inactive"
  | .active => "active"
  | .uncertain => "uncertain"
def snapshotCapability (snapshot : Forms.Snapshot) : String := match snapshot.capabilities.draft with
  | .text => "text"
  | .native => "native"
  | .checked => "checked"
  | .options => "options"
  | .files => "files"
def snapshotCanSelect (snapshot : Forms.Snapshot) : Bool := snapshot.capabilities.selection
def snapshotHasSelection (snapshot : Forms.Snapshot) : Bool := snapshot.selection.isSome
def snapshotSelectionStart (snapshot : Forms.Snapshot) : Nat :=
  (snapshot.selection.map (·.start.value)).getD 0
def snapshotSelectionStop (snapshot : Forms.Snapshot) : Nat :=
  (snapshot.selection.map (·.stop.value)).getD 0
def snapshotSelectionDirection (snapshot : Forms.Snapshot) : String :=
  match snapshot.selection.map (·.direction) with
  | some Forms.SelectionDirection.forward => "forward"
  | some Forms.SelectionDirection.backward => "backward"
  | _ => "none"

end Web.Browser
