namespace Web.Forms

structure Utf16Offset where
  value : Nat
  deriving BEq, DecidableEq, Repr

inductive SelectionDirection where
  | forward
  | backward
  | none
  deriving BEq, DecidableEq, Repr

structure Selection where
  start : Utf16Offset
  stop : Utf16Offset
  direction : SelectionDirection := .none
  deriving BEq, DecidableEq, Repr

inductive Draft where
  | text (value : String)
  | checked (value : Bool)
  | options (values : List String)
  deriving BEq, DecidableEq, Repr

inductive Composition where
  | inactive
  | active
  | uncertain
  deriving BEq, DecidableEq, Repr

inductive DraftCapability where
  | text
  | native
  | checked
  | options
  | files
  deriving BEq, DecidableEq, Repr

structure Capabilities where
  draft : DraftCapability := .text
  selection : Bool := true
  deriving BEq, DecidableEq, Repr

structure Snapshot where
  draft : Draft := .text ""
  selection : Option Selection := none
  composition : Composition := .inactive
  capabilities : Capabilities := {}
  deriving BEq, DecidableEq, Repr

inductive ObservationKind where
  | edit
  | intent
  | compositionStart
  | compositionEnd
  | selection
  | change
  | reset
  | hydrateAdopt
  | blur
  deriving BEq, DecidableEq, Repr

structure Observation where
  serial : Nat
  kind : ObservationKind
  snapshot : Snapshot
  inputType : String := ""
  data : Option String := none
  deriving BEq, DecidableEq, Repr

inductive CompositionPolicy where
  | defer
  | replace
  deriving BEq, DecidableEq, Repr

inductive Reconciliation where
  | user
  | external
  deriving BEq, DecidableEq, Repr

structure Policy where
  composition : CompositionPolicy := .defer
  reconciliation : Reconciliation := .user
  deriving BEq, DecidableEq, Repr

structure Replacement where
  revision : Nat
  basedOn : Nat
  snapshot : Snapshot
  deriving BEq, DecidableEq, Repr

structure EditingState where
  snapshot : Snapshot
  lastObservation : Nat := 0
  editRevision : Nat := 0
  externalRevision : Nat := 0
  pending : Option Replacement := none
  deriving BEq, DecidableEq, Repr

inductive Input where
  | observe (observation : Observation)
  | replace (replacement : Replacement)
  deriving BEq, DecidableEq, Repr

structure ControlObservation where
  identity : String
  observation : Observation
  deriving BEq, DecidableEq, Repr

structure Submitter where
  identity : String := ""
  name : String := ""
  value : String := ""
  action : String := ""
  method : String := "get"
  enctype : String := "application/x-www-form-urlencoded"
  target : String := ""
  noValidate : Bool := false
  deriving BEq, DecidableEq, Repr

structure Submission where
  controls : List ControlObservation := []
  submitter : Option Submitter := none
  deriving BEq, DecidableEq, Repr

inductive FormInput where
  | reset (controls : List ControlObservation)
  | submit (submission : Submission)
  | hydrateAdopt (controls : List ControlObservation)
  deriving BEq, DecidableEq, Repr

inductive SubmissionMode where
  | native
  | intercept
  deriving BEq, DecidableEq, Repr

structure Field (Value Error : Type) where
  editing : EditingState
  baseline : Draft
  validation : Except Error Value
  touched : Bool := false
  dirty : Bool := false
  deriving Repr

inductive Movement where
  | preserving
  | fallback
  deriving BEq, DecidableEq, Repr

structure EditableList (Key : Type) where
  renderedOrder : List Key
  requestedOrder : Option (List Key) := none
  composing : List Key := []
  deriving BEq, DecidableEq, Repr

end Web.Forms
