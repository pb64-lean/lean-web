import Workspace.App

namespace Web.Examples.Workspace.AppTest

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def expectOk (label : String) (value : Except String α) : IO α :=
  match value with
  | .ok result => pure result
  | .error message => throw <| IO.userError (label ++ ": " ++ message)

private def exampleProps : Props := ⟨"/", "2026-09-12"⟩

private def transition (model : Model) (message : Msg) : Step effects Model Msg String :=
  update exampleProps model message

private def input (serial : Nat) (text : String) : Forms.Input :=
  .observe { serial, kind := .edit, snapshot := { draft := .text text } }

private def runPlan (workspace : Workspace) (plan : Plan effects Msg) : IO Msg := do
  let [.start key start] := plan.directives
    | throw <| IO.userError "Expected one workspace operation"
  assertEqual "operation uses workspace key" key.value "workspace"
  let result := start.task.run (effects := effects) 1 fun operation => Id.run do
    let request := operation.request
    if request.url != "/api/workspace" then return .error (.policy "Unexpected workspace URL")
    let outcome := if request.method == "GET" then .ok workspace else
      if request.method == "POST" then
        match String.fromUTF8? request.body with
        | some body => applyCommand workspace body
        | none => .error "Invalid request bytes"
      else .error "Unexpected workspace method"
    let (status, body) := match outcome with
      | .ok value => (200, (encodeWorkspace value).toOption.getD "")
      | .error error => (409, (Codec.serialize (.object [("error", .string error)]) workspaceLimits).toOption.getD "")
    return .ok { status, headers := #[("Content-Type", "application/json")], body := body.toUTF8 }
  let some message := result | throw <| IO.userError "Workspace operation did not finish"
  return message

private def settle (workspace : Workspace) (step : Step effects Model Msg String) :
    IO (Step effects Model Msg String) := do
  return transition step.state (← runPlan workspace step.plan)

private def request (plan : Plan effects Msg) : IO SaveRequest := do
  let [.start _ start] := plan.directives
    | throw <| IO.userError "Expected one save operation"
  let .request operation _ := start.task
    | throw <| IO.userError "Expected a save request"
  assertEqual "save uses HTTP POST" operation.request.method "POST"
  let some body := String.fromUTF8? operation.request.body
    | throw <| IO.userError "Expected UTF-8 request bytes"
  match Codec.decodeText commandCodec body with
  | .ok command => return command
  | .error _ => throw <| IO.userError "Save request did not decode"

private def title (model : Model) : Option String :=
  model.editor.map fun editor => editingText editor.title

private def itemIds (model : Model) : List Nat := (filteredItems model).map (·.id)

private def lostCreateResponse (saving : Step effects Model Msg String) (committed : Workspace) : IO Unit := do
  let failed := transition saving.state (.failed "The create response did not arrive.")
  assertEqual "lost create response keeps draft" (title failed.state) (title saving.state)
  assertEqual "lost create response marks uncertain creation"
    (failed.state.editor.map (·.createUncertain)) (some true)
  let refreshed ← settle committed (transition failed.state .reload)
  assertEqual "refresh adopts committed creation" refreshed.state.workspace.items.length committed.items.length
  assertEqual "refresh preserves uncertain creation"
    (refreshed.state.editor.map (·.createUncertain)) (some true)
  assertEqual "refresh preserves unsaved draft" (title refreshed.state) (title saving.state)
  let existingId := committed.nextId - 1
  let opened := transition refreshed.state (.openTask existingId)
  assertEqual "opening matching task selects update mode" (opened.state.editor.map (·.isNew)) (some false)
  assertEqual "opening matching task resolves creation uncertainty"
    (opened.state.editor.map (·.createUncertain)) (some false)
  let edited := transition opened.state (.editTitle (input 1 "Review the saved usability session"))
  let retry := transition edited.state .save
  assertEqual "recovered task saves as an update" (← request retry.plan).kind "update"
  assertEqual "recovered task retains its identity" (← request retry.plan).item.id existingId
  let finished ← settle committed retry
  assertEqual "recovery does not create a duplicate" finished.state.workspace.items.length committed.items.length
  assertEqual "recovery updates saved task"
    ((finished.state.workspace.items.find? (·.id == existingId)).map (·.title))
    (some "Review the saved usability session")

set_option maxRecDepth 2048 in
def run : IO Unit := do
  let initial := appInit exampleProps
  assertEqual "initial load state" (initial.state.loaded, initial.state.busy, initial.state.pending) (false, true, "load")
  assertEqual "initial activation starts one operation" (appActivate initial).directives.length 1
  assertEqual "initial loading suppresses reload" (transition initial.state .reload).plan.directives.length 0
  assertEqual "initial loading suppresses new task" (transition initial.state .newTask).state.editor.isNone true
  let ready := transition initial.state (← runPlan seed (appActivate initial))
  assertEqual "loading commits workspace" ready.state.workspace seed
  assertEqual "loaded lifecycle" (ready.state.loaded, ready.state.busy, ready.state.pending) (true, false, "")
  assertEqual "loading does not close a dialog" ready.outputs []
  let opened := transition ready.state .newTask
  assertEqual "new task opens editor" (title opened.state) (some "")
  assertEqual "new task requests dialog focus" opened.outputs ["dialog-opened"]
  let invalid := transition opened.state .save
  assertEqual "invalid save emits no request" invalid.plan.directives.length 0
  assertEqual "invalid save keeps editor and text" (title invalid.state) (some "")
  assertEqual "invalid save shows field error" (invalid.state.editor.map (fun editor => !editor.error.isEmpty)) (some true)
  let edited := transition invalid.state (.editTitle (input 1 "  Schedule a usability session  "))
  assertEqual "editing preserves the literal draft" (title edited.state) (some "  Schedule a usability session  ")
  assertEqual "title edit clears validation error" (edited.state.editor.map (·.error)) (some "")
  let described := transition edited.state (.editDescription (input 1 "Invite five customers.\nTest keyboard navigation."))
  let dated := transition described.state (.editDue (input 1 "2026-02-29"))
  let invalidDate := transition dated.state .save
  assertEqual "invalid date does not submit" invalidDate.plan.directives.length 0
  assertEqual "invalid date draft remains available" (invalidDate.state.editor.map (fun editor => editingText editor.due)) (some "2026-02-29")
  let corrected := transition invalidDate.state (.editDue (input 2 "2028-02-29"))
  let project := transition corrected.state (.editProject "2")
  let assigned := transition project.state (.editAssignee "Jules")
  let saving := transition assigned.state .save
  let command ← request saving.plan
  assertEqual "save carries selected project and assignee" (command.item.project, command.item.assignee) (2, "Jules")
  assertEqual "save trims title at submission" command.item.title "Schedule a usability session"
  assertEqual "save carries expected revision" command.expectedRevision seed.revision
  assertEqual "new task uses create command" command.kind "create"
  assertEqual "save marks pending mutation" (saving.state.busy, saving.state.pending) (true, "create")
  for message in [Msg.save, .toggleComplete 1, .reload, .newTask, .cancelEditor, .navigate "/projects"] do
    let ignored := transition saving.state message
    assertEqual "busy state emits no duplicate operation" ignored.plan.directives.length 0
    assertEqual "busy state preserves pending action" ignored.state.pending "create"
    assertEqual "busy state preserves draft" (title ignored.state) (title saving.state)
    assertEqual "busy state preserves route" ignored.state.path saving.state.path
  let saved ← settle seed saving
  assertEqual "successful save closes editor" saved.state.editor.isNone true
  assertEqual "successful save clears pending state" (saved.state.busy, saved.state.pending, saved.state.pendingItem) (false, "", none)
  assertEqual "successful save communicates completion" (saved.state.notice, saved.outputs) ("Task created", ["dialog-closed"])
  assertEqual "successful save uses returned workspace" (saved.state.workspace.revision, saved.state.workspace.items.length) (1, 19)
  lostCreateResponse saving saved.state.workspace
  let some created := saved.state.workspace.items.find? (·.id == 19)
    | throw <| IO.userError "Created task was missing"
  let confirmation := transition saved.state (.requestDelete created.id)
  assertEqual "delete requests confirmation" (confirmation.state.deleteCandidate, confirmation.outputs) (some created, ["confirm-opened"])
  let cancelled := transition confirmation.state .cancelDelete
  assertEqual "cancelled deletion does not mutate" (cancelled.state.deleteCandidate, cancelled.plan.directives.length) (none, 0)
  let failedDelete := transition confirmation.state (.failed "Could not reach the workspace server.")
  let retryDelete ← settle saved.state.workspace (transition failedDelete.state .reload)
  assertEqual "refresh preserves deletion choice" retryDelete.state.deleteCandidate (some created)
  let removedElsewhere ← expectOk "remove task elsewhere" (apply saved.state.workspace ⟨"delete", saved.state.workspace.revision, created⟩)
  let refreshedDelete ← settle removedElsewhere (transition failedDelete.state .reload)
  assertEqual "refresh closes deletion for missing task" refreshedDelete.state.deleteCandidate none
  let deleting := transition confirmation.state .confirmDelete
  assertEqual "delete command identifies selected task" (← request deleting.plan).item.id created.id
  assertEqual "repeated delete is ignored while pending" (transition deleting.state .confirmDelete).plan.directives.length 0
  let deleted ← settle saved.state.workspace deleting
  assertEqual "deletion stores undo value" deleted.state.undo (some created)
  assertEqual "deletion removes task" (deleted.state.workspace.items.any (·.id == created.id)) false
  assertEqual "deletion closes confirmation" deleted.state.deleteCandidate none
  let restoring := transition deleted.state .undoDelete
  assertEqual "undo emits restore command" (← request restoring.plan).kind "restore"
  let restored ← settle deleted.state.workspace restoring
  assertEqual "undo restores original task" (restored.state.workspace.items.find? (·.id == created.id)) (some created)
  assertEqual "undo clears after success" restored.state.undo none
  assertEqual "undo communicates completion" restored.state.notice "Task restored"
  let unreachable := transition restoring.state (.failed "Unable to reach the workspace.")
  assertEqual "failed undo keeps its task" unreachable.state.undo (some created)
  assertEqual "failed undo remains visible" unreachable.state.notice "Task deleted"
  let concurrentItem := { created with id := 0, title := "Another browser's task" }
  let concurrent ← expectOk "concurrent task creation" (apply deleted.state.workspace
    ⟨"create", deleted.state.workspace.revision, concurrentItem⟩)
  let undoConflict ← settle concurrent restoring
  assertEqual "conflicting undo keeps its task" undoConflict.state.undo (some created)
  assertEqual "conflicting undo remains visible" undoConflict.state.notice "Task deleted"
  let undoRefresh ← settle concurrent (transition undoConflict.state .reload)
  assertEqual "refresh keeps deleted task available for undo" undoRefresh.state.undo (some created)
  assertEqual "refresh keeps undo visible" undoRefresh.state.notice "Task deleted"
  let undoRetry := transition undoRefresh.state .undoDelete
  assertEqual "retried undo uses refreshed revision" (← request undoRetry.plan).expectedRevision concurrent.revision
  let undoRetried ← settle concurrent undoRetry
  assertEqual "retried undo restores task" (undoRetried.state.workspace.items.find? (·.id == created.id)) (some created)
  assertEqual "retried undo clears its action" undoRetried.state.undo none
  let elsewhere ← expectOk "external task restoration" (apply deleted.state.workspace
    ⟨"restore", deleted.state.workspace.revision, created⟩)
  let externallyRestored ← settle elsewhere (transition deleted.state .reload)
  assertEqual "refresh clears undo after external restoration" externallyRestored.state.undo none
  assertEqual "refresh clears stale deletion notice" externallyRestored.state.notice ""
  let dismissed := transition deleted.state .dismissNotice
  assertEqual "dismiss notice clears undo" (dismissed.state.notice, dismissed.state.undo) ("", none)
  let toggling := transition restored.state (.toggleComplete created.id)
  assertEqual "completion command changes status" (← request toggling.plan).item.status "done"
  let completed ← settle restored.state.workspace toggling
  let reopening := transition completed.state (.toggleComplete created.id)
  assertEqual "completed task can return to backlog" (← request reopening.plan).item.status "backlog"
  let editingExisting := transition ready.state (.openTask 2)
  let localDraft := transition editingExisting.state (.editTitle (input 1 "A shared homepage direction"))
  let firstAttempt := transition localDraft.state .save
  let externalItem := { created with id := 0, title := "Work added in another browser" }
  let external ← expectOk "external update" (apply seed ⟨"create", seed.revision, externalItem⟩)
  let conflicted ← settle external firstAttempt
  assertEqual "conflict stops pending request" conflicted.state.busy false
  assertEqual "conflict error is visible" (conflicted.state.error.startsWith "conflict:") true
  assertEqual "conflict preserves unsaved title" (title conflicted.state) (some "A shared homepage direction")
  let refreshing := transition conflicted.state .reload
  assertEqual "refresh preserves unsaved title" (title refreshing.state) (title conflicted.state)
  let refreshed ← settle external refreshing
  assertEqual "refresh adopts newest revision" refreshed.state.workspace.revision 1
  assertEqual "refresh keeps editor draft" (title refreshed.state) (title conflicted.state)
  let retry := transition refreshed.state .save
  assertEqual "retry uses refreshed revision" (← request retry.plan).expectedRevision 1
  let retried ← settle external retry
  assertEqual "retry saves preserved draft" ((retried.state.workspace.items.find? (·.id == 2)).map (·.title)) (some "A shared homepage direction")
  assertEqual "retry preserves external task" ((retried.state.workspace.items.find? (·.id == 19)).map (·.title)) (some externalItem.title)
  assertEqual "retry commits second revision" retried.state.workspace.revision 2
  let searching := transition ready.state (.searchInput (input 1 "  HOMEPAGE "))
  assertEqual "search ignores case and surrounding spaces" (itemIds searching.state) [2]
  let projectSearch := transition ready.state (.searchInput (input 1 "design system"))
  assertEqual "search includes project names" (itemIds projectSearch.state) [18, 17, 16, 15, 14, 13]
  let status := transition ready.state (.setStatusFilter "review")
  let priority := transition status.state (.setPriorityFilter "medium")
  let assignee := transition priority.state (.setAssigneeFilter "Jules")
  assertEqual "parallel filters combine" (itemIds assignee.state) [9, 3]
  let clear := transition { assignee.state with query := editState "story" } .clearFilters
  assertEqual "clear filters restores all tasks" (filteredItems clear.state).length 18
  let navigation := transition { searching.state with editor := localDraft.state.editor, sidebarOpen := true } (.navigate "/projects/2")
  assertEqual "navigation requests history update" navigation.outputs ["route:/projects/2"]
  assertEqual "navigation closes editor and sidebar" (navigation.state.editor.isNone, navigation.state.sidebarOpen) (true, false)
  assertEqual "navigation resets search" (editingText navigation.state.query) ""
  assertEqual "project route scopes tasks" (itemIds navigation.state) [12, 11, 10, 9, 8, 7]
  let received := appReceive { props := exampleProps, state := { assignee.state with query := editState "homepage" } } ⟨"/projects/2", exampleProps.today⟩
  assertEqual "browser history navigation resets filters" (itemIds received.state.state) [12, 11, 10, 9, 8, 7]
  let mine := transition ready.state (.navigate "/tasks")
  assertEqual "my tasks scopes assignee" (itemIds mine.state) [15, 7, 6, 1]
  assertEqual "known routes are accepted" (validPath "/projects/3") true
  assertEqual "unknown routes remain distinguishable" (validPath "/projects/4") false
  let board := transition ready.state (.setLayout "board")
  assertEqual "layout preference emits host output" (board.state.layout, board.outputs) ("board", ["layout:board"])
  let sortItems := [
    { created with id := 1, due := "", priority := "high" },
    { created with id := 2, due := "2026-09-20", priority := "medium" },
    { created with id := 3, due := "2026-09-10", priority := "low" }]
  let sorting := { ready.state with workspace := { seed with items := sortItems } }
  assertEqual "due dates put undated tasks last" (itemIds (transition sorting (.setSort "due")).state) [3, 2, 1]
  assertEqual "priority order is high to low" (itemIds (transition sorting (.setSort "priority")).state) [1, 2, 3]
  assertEqual "recent order uses descending identity" (itemIds (transition sorting (.setSort "recent")).state) [3, 2, 1]
  assertEqual "past incomplete task is overdue" (overdue ready.state { created with due := "2026-09-11" }) true
  assertEqual "today is not overdue" (overdue ready.state { created with due := "2026-09-12" }) false
  assertEqual "completed task is not overdue" (overdue ready.state { created with due := "2026-09-11", status := "done" }) false
  assertEqual "undated task is not overdue" (overdue ready.state { created with due := "" }) false

end Web.Examples.Workspace.AppTest

def main : IO Unit := Web.Examples.Workspace.AppTest.run
