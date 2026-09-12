import Workspace.View
import Compiler.CapabilityTypes

namespace Web.Examples.Workspace

def makeEditor (item : WorkItem) (isNew : Bool) : Editor :=
  { item, title := editState item.title, description := editState item.description,
    due := editState item.due, isNew }

def editorItem (editor : Editor) : WorkItem :=
  { editor.item with
    title := (editingText editor.title).trimAscii.toString
    description := editingText editor.description
    due := (editingText editor.due).trimAscii.toString }

def loadPlan : Plan effects Msg :=
  .single (.start ⟨"workspace"⟩ (TaskStart.ofTask (Task.perform (effects := effects) .load) Msg.loaded Msg.failed))

def submit (model : Model) (kind : String) (item : WorkItem) : Step effects Model Msg String :=
  if model.busy || !model.loaded then .stay model else
  match encodeCommand { kind, expectedRevision := model.workspace.revision, item } with
  | .error error => .stay { model with error }
  | .ok body =>
    { state := { model with busy := true, error := "", notice := "", pending := kind, pendingItem := some item }
      plan := .single (.start ⟨"workspace"⟩ (TaskStart.ofTask (Task.perform (effects := effects) (.save body)) Msg.loaded Msg.failed)) }

def changeEditor (model : Model) (f : Editor → Editor) : Step effects Model Msg String :=
  .stay (if model.busy then model else { model with editor := model.editor.map f })

def update (_ : Props) (model : Model) (message : Msg) : Step effects Model Msg String :=
  match message with
  | .navigate path =>
    if model.busy then .stay model else
      { state := { model with
          path, sidebarOpen := false, editor := none, deleteCandidate := none
          statusFilter := "all", priorityFilter := "all", assigneeFilter := "all", query := editState "" }
        outputs := ["route:" ++ path] }
  | .searchInput input => .stay { model with query := Forms.reduce {} model.query input }
  | .setStatusFilter value => .stay { model with statusFilter := value }
  | .setPriorityFilter value => .stay { model with priorityFilter := value }
  | .setAssigneeFilter value => .stay { model with assigneeFilter := value }
  | .setSort value => .stay { model with sort := value }
  | .setLayout value => { state := { model with layout := value }, outputs := ["layout:" ++ value] }
  | .clearFilters => .stay { model with query := editState "", statusFilter := "all", priorityFilter := "all", assigneeFilter := "all" }
  | .toggleSidebar => .stay { model with sidebarOpen := !model.sidebarOpen }
  | .dismissNotice => .stay { model with notice := "", undo := none }
  | .reload =>
    if model.busy then .stay model else
      { state := { model with busy := true, pending := "load", error := "" }, plan := loadPlan }
  | .loaded workspace =>
    let mutation := model.pending != "load"
    let undo := if model.pending == "delete" then model.pendingItem else if !mutation then
      model.undo.filter (fun item => !workspace.items.any (·.id == item.id)) else none
    let notice := if model.pending == "create" then "Task created" else if model.pending == "update" then "Task updated"
      else if model.pending == "delete" then "Task deleted" else if model.pending == "restore" then "Task restored"
      else if undo.isSome then "Task deleted" else ""
    { state := { model with
        workspace, loaded := true, busy := false, pending := "", pendingItem := none
        error := "", notice
        editor := if mutation then none else model.editor,
        deleteCandidate := if mutation then none else model.deleteCandidate.bind fun item => workspace.items.find? (·.id == item.id),
        undo }
      outputs := if mutation then ["dialog-closed"] else [] }
  | .failed error =>
    .stay { model with
      busy := false, pending := "", pendingItem := none, error
      editor := if model.pending == "create" then model.editor.map fun editor => { editor with createUncertain := true } else model.editor
      notice := if model.undo.isSome then "Task deleted" else model.notice }
  | .newTask =>
    if model.busy || !model.loaded then .stay model else
      { state := { model with editor := some (makeEditor
          ⟨0, "", "", (activeProject model.path).getD 1, "backlog", "medium", "Maya", ""⟩ true), error := "" }
        outputs := ["dialog-opened"] }
  | .openTask id =>
    if model.busy then .stay model else
      { state := { model with editor := (model.workspace.items.find? (·.id == id)).map (makeEditor · false), error := "" }
        outputs := ["dialog-opened"] }
  | .cancelEditor =>
    if model.busy then .stay model else
      { state := { model with editor := none, error := "" }, outputs := ["dialog-closed"] }
  | .editTitle input => changeEditor model fun editor => { editor with title := Forms.reduce {} editor.title input, error := "" }
  | .editDescription input => changeEditor model fun editor => { editor with description := Forms.reduce {} editor.description input }
  | .editDue input => changeEditor model fun editor => { editor with due := Forms.reduce {} editor.due input, error := "" }
  | .editProject value => changeEditor model fun editor => { editor with item := { editor.item with project := value.toNat?.getD 1 } }
  | .editStatus value => changeEditor model fun editor => { editor with item := { editor.item with status := value } }
  | .editPriority value => changeEditor model fun editor => { editor with item := { editor.item with priority := value } }
  | .editAssignee value => changeEditor model fun editor => { editor with item := { editor.item with assignee := value } }
  | .save =>
    match model.editor with
    | none => .stay model
    | some editor =>
      let item := editorItem editor
      match validateItem item with
      | .error error => changeEditor model fun editor => { editor with error }
      | .ok () => submit model (if editor.isNew then "create" else "update") item
  | .toggleComplete id =>
    match model.workspace.items.find? (·.id == id) with
    | none => .stay model
    | some item => submit model "update" { item with status := if item.status == "done" then "backlog" else "done" }
  | .requestDelete id =>
    if model.busy then .stay model else
      { state := { model with deleteCandidate := model.workspace.items.find? (·.id == id) }
        outputs := ["confirm-opened"] }
  | .cancelDelete =>
    if model.busy then .stay model else
      { state := { model with deleteCandidate := none }, outputs := ["confirm-closed"] }
  | .confirmDelete => match model.deleteCandidate with
    | none => .stay model
    | some item => submit model "delete" item
  | .undoDelete => match model.undo with
    | none => .stay model
    | some item => submit model "restore" item

def component : Component effects Props Model Msg String (Html Msg) where
  init props := { path := props.path, today := props.today, busy := true, pending := "load" }
  receive _ props model := .stay { model with
    path := props.path, today := props.today, editor := none, deleteCandidate := none, sidebarOpen := false
    query := if model.path == props.path then model.query else editState ""
    statusFilter := if model.path == props.path then model.statusFilter else "all"
    priorityFilter := if model.path == props.path then model.priorityFilter else "all"
    assigneeFilter := if model.path == props.path then model.assigneeFilter else "all" }
  update := update
  view _ := view
  activate _ _ := loadPlan

def provider : Compiler.Capability.Provider effects .browser where
  encode
    | .load => .ok "load"
    | .save body => .ok ("save:" ++ body)
  success _ := decodeWorkspace
  failure _ error := .ok error

def props (path today : String) : Props := ⟨path, today⟩
def appInit (props : Props) := component.initialState props
def appView (state : ComponentState Props Model) := component.view state.props state.state
def appActivate (state : ComponentState Props Model) := component.activate state.props state.state
def appUpdate (state : ComponentState Props Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Props Model) (props : Props) := component.transition state (.props props)
def routeSupported (path : String) : Bool := validPath path
def newTask : Msg := .newTask
def closeEditor : Msg := .cancelEditor
def closeDelete : Msg := .cancelDelete
def setLayout (value : String) : Msg := .setLayout value
def taskCount (state : ComponentState Props Model) : Nat := state.state.workspace.items.length

end Web.Examples.Workspace
