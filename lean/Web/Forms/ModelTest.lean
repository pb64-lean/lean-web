import Forms.ModelTheorems

namespace Web.Forms.Test

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def assertFailure (label : String) (actual : Except (List String) α)
    (expected : List String) : IO Unit :=
  match actual with
  | .error errors => assertEqual label errors expected
  | .ok _ => throw <| IO.userError s!"{label}: expected validation failure"

private def snapshot (value : String) (composition : Composition := .inactive) : Snapshot :=
  { draft := .text value, composition }

private def observation (serial : Nat) (kind : ObservationKind) (value : String)
    (composition : Composition := .inactive) : Input :=
  .observe ⟨serial, kind, snapshot value composition, "", none⟩

private def replacement (revision basedOn : Nat) (value : String) : Input :=
  .replace ⟨revision, basedOn, snapshot value⟩

private def positive (draft : Draft) : Except (List String) Nat :=
  match draft with
  | .text value => match value.toNat? with
    | some number => if number > 0 then .ok number else .error ["positive"]
    | none => .error ["integer"]
  | _ => .error ["text"]

def run : IO Unit := do
  let initial : EditingState := { snapshot := snapshot "" }
  let first := reduce {} initial (observation 1 .edit "a")
  let equalEdit := reduce {} first (observation 2 .edit "a")
  assertEqual "every accepted edit advances revision" equalEdit.editRevision 2
  assertEqual "same observation is ignored" (reduce {} equalEdit (observation 2 .edit "late")) equalEdit
  assertEqual "old observation is ignored" (reduce {} equalEdit (observation 1 .edit "late")) equalEdit
  let change := reduce {} equalEdit (observation 3 .change "a")
  assertEqual "change following input does not duplicate the edit" change.editRevision 2
  let intent := reduce {} change (observation 4 .intent "future")
  assertEqual "beforeinput intent is not applied as an edit" intent.snapshot.draft (.text "a")
  let composing := reduce {} intent (observation 5 .compositionStart "a")
  let compositionEdit := reduce {} composing (observation 6 .edit "あ" .active)
  let ended := reduce {} compositionEdit (observation 7 .compositionEnd "あ")
  assertEqual "composition end deduplicates final input" ended.editRevision 3
  assertEqual "composition end clears active status" ended.snapshot.composition .inactive
  let changedEnd := reduce {} compositionEdit (observation 7 .compositionEnd "愛")
  assertEqual "composition end adopts an unseen final draft" changedEnd.snapshot.draft (.text "愛")
  assertEqual "composition end does not count a following native input" changedEnd.editRevision 3
  let beforeEnd := reduce {} initial (observation 1 .edit "愛" .active)
  let inputThenEnd := reduce {} beforeEnd (observation 2 .compositionEnd "愛")
  let beforeInput := reduce {} initial (observation 1 .compositionEnd "愛")
  let endThenInput := reduce {} beforeInput (observation 2 .edit "愛")
  assertEqual "input then composition end counts one edit" inputThenEnd.editRevision 1
  assertEqual "composition end then input counts one edit" endThenInput.editRevision 1
  let queued := reduce { reconciliation := .external } compositionEdit (replacement 1 3 "server")
  assertEqual "external replacement is deferred" queued.snapshot.draft (.text "あ")
  assertEqual "replacement is visible in pure state" (queued.pending.map (·.snapshot.draft)) (some (.text "server"))
  let external := reduce { reconciliation := .external } queued (observation 7 .compositionEnd "あ")
  assertEqual "external reconciliation applies matching revision" external.snapshot.draft (.text "server")
  let user := reduce {} queued (observation 7 .compositionEnd "あ")
  assertEqual "user reconciliation keeps final draft" user.snapshot.draft (.text "あ")
  assertEqual "user reconciliation clears pending replacement" user.pending none
  let newer := reduce { reconciliation := .external } queued (observation 7 .edit "あ" .active)
  assertEqual "same-value user edit excludes queued replacement" newer.pending none
  let stale := reduce { reconciliation := .external } newer (replacement 2 3 "stale")
  assertEqual "external replacement cannot override newer edit" stale.snapshot.draft (.text "あ")
  assertEqual "rejected replacement revision is consumed" stale.externalRevision 2
  assertEqual "old external revision cannot return" (reduce {} stale (replacement 1 4 "old")) stale
  let explicit := reduce { composition := .replace } compositionEdit (replacement 1 3 "reset")
  assertEqual "explicit replacement ends composition" explicit.snapshot.composition .inactive
  assertEqual "explicit replacement applies value" explicit.snapshot.draft (.text "reset")
  let adopted := reduce {} initial (observation 1 .hydrateAdopt "preloaded" .uncertain)
  assertEqual "hydration preserves uncertain composition" adopted.snapshot.composition .uncertain
  assertEqual "hydration adopts live draft" adopted.editRevision 1
  let pending := reduce { reconciliation := .external } adopted (replacement 1 1 "external")
  assertEqual "uncertain editing defers writes" pending.snapshot.draft (.text "preloaded")
  let blurred := reduce { reconciliation := .external } pending (observation 2 .blur "preloaded")
  assertEqual "blur resolves uncertain composition" blurred.snapshot.draft (.text "external")
  let noncomposing := reduce {} adopted (observation 2 .edit "preloaded")
  assertEqual "reliable noncomposing input resolves uncertainty" noncomposing.snapshot.composition .inactive
  let reset := reduce {} queued (observation 8 .reset "default")
  assertEqual "completed reset observes default value" reset.snapshot.draft (.text "default")
  assertEqual "reset clears pending work and composition" (reset.pending, reset.snapshot.composition) (none, .inactive)
  let selected := reduce {} ended (.observe {
    serial := 8, kind := .selection
    snapshot := { ended.snapshot with selection := some ⟨⟨1⟩, ⟨3⟩, .backward⟩ } })
  assertEqual "selection keeps UTF16 offsets and direction" selected.snapshot.selection (some ⟨⟨1⟩, ⟨3⟩, .backward⟩)
  assertEqual "selection does not create an edit" selected.editRevision ended.editRevision
  let field := Field.init positive (snapshot "12")
  let invalid := field.update positive {} (observation 1 .edit "1e-")
  assertEqual "invalid permissive numeric draft is retained" invalid.editing.snapshot.draft (.text "1e-")
  assertFailure "structured validation errors" invalid.validation ["integer"]
  assertEqual "editing flags" (invalid.touched, invalid.dirty) (true, true)
  let submitted := invalid.submit positive
  assertEqual "invalid submission has no domain value" submitted.2 none
  assertEqual "invalid submission retains draft" submitted.1.editing invalid.editing
  let corrected := invalid.update positive {} (observation 2 .edit "12")
  assertEqual "returning to baseline clears dirty" corrected.dirty false
  assertEqual "valid submission returns validated domain value" (corrected.submit positive).2 (some 12)
  let revised := corrected.receive (fun _ => .error ["disabled"]) {}
  assertFailure "props receipt reruns validation" revised.validation ["disabled"]
  assertEqual "props validation does not discard draft" revised.editing corrected.editing
  let controls : List ControlObservation := [
    ⟨"other", ⟨3, .reset, snapshot "99", "", none⟩, none⟩,
    ⟨"amount", ⟨3, .reset, snapshot "0", "", none⟩, none⟩]
  let adoptedField := corrected.adopt positive {} "amount" controls
  let adoptedEditing := corrected.editing.adopt {} "amount" controls
  assertEqual "submit-only adoption acknowledges the browser serial" adoptedEditing.lastObservation 3
  assertEqual "submit-only adoption accepts matching native value" adoptedEditing.snapshot.draft (.text "0")
  assertEqual "submit-only adoption ignores another owner"
    (adoptedEditing.adopt {} "amount" [⟨"amount", ⟨4, .change, snapshot "foreign", "", none⟩, some "child"⟩]) adoptedEditing
  assertEqual "form observations route to matching field" adoptedField.editing.snapshot.draft (.text "0")
  assertFailure "form adoption validates resulting draft" adoptedField.validation ["positive"]
  let list : EditableList String := { renderedOrder := ["a", "b"] }
  let active := list.setComposition "a" true
  let deferred := active.request .fallback .defer ["b", "a"]
  assertEqual "movement fallback retains rendered order" deferred.renderedOrder ["a", "b"]
  assertEqual "pending order is explicit pure state" deferred.requestedOrder (some ["b", "a"])
  let activeBoth := deferred.setComposition "b" true
  let oneEnded := activeBoth.setComposition "a" false
  assertEqual "all active controls must finish before movement" oneEnded.renderedOrder ["a", "b"]
  let allEnded := oneEnded.setComposition "b" false
  assertEqual "pending order applies after composition" allEnded.renderedOrder ["b", "a"]
  assertEqual "applied order leaves no pending movement" allEnded.requestedOrder none
  assertEqual "preserving movement applies during composition"
    (active.request .preserving .defer ["b", "a"]).renderedOrder ["b", "a"]
  assertEqual "explicit composition-ending movement applies order"
    (active.request .fallback .replace ["b", "a"]).renderedOrder ["b", "a"]
  assertEqual "explicit composition-ending movement clears composition"
    (active.request .fallback .replace ["b", "a"]).composing []

end Web.Forms.Test

def main : IO Unit := Web.Forms.Test.run
