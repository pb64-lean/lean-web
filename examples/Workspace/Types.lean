import Workspace.Model
import Core.Transition
import Http.Types
import Forms.Controls
import Wasm.Application

namespace Web.Examples.Workspace

structure Props where
  path : String
  today : String

def editState (value : String) : Forms.EditingState :=
  { snapshot := { draft := .text value } }

def editingText (state : Forms.EditingState) : String :=
  match state.snapshot.draft with | .text value => value | _ => ""

def projects : List (Nat × String × String) := [
  (1, "Website redesign", "A clearer home for everything we are building."),
  (2, "Mobile app", "Thoughtful details for work on the move."),
  (3, "Design system", "Consistent foundations, exceptional experiences.")]

def projectName (id : Nat) : String :=
  ((projects.find? (fun p => p.1 == id)).map (·.2.1)).getD "Unknown project"

def projectDescription (id : Nat) : String :=
  ((projects.find? (fun p => p.1 == id)).map (·.2.2)).getD ""

def members : List String := ["Maya", "Alex", "Sam", "Jules"]
def statusOptions : List (String × String) :=
  [("backlog", "To do"), ("in-progress", "In progress"), ("review", "In review"), ("done", "Done")]
def priorityOptions : List (String × String) := [("low", "Low"), ("medium", "Medium"), ("high", "High")]
def statusLabel (value : String) : String :=
  ((statusOptions.find? (·.1 == value)).map Prod.snd).getD value

def activeProject (path : String) : Option Nat :=
  if path == "/projects/1" then some 1 else if path == "/projects/2" then some 2
  else if path == "/projects/3" then some 3 else none

def routePolicy : Web.Wasm.Application.RoutePolicy := .patterns #[
  { segments := #[] },
  { segments := #[.literal "tasks"] },
  { segments := #[.literal "projects"] },
  { segments := #[.literal "projects", .literal "1"] },
  { segments := #[.literal "projects", .literal "2"] },
  { segments := #[.literal "projects", .literal "3"] },
  { segments := #[.literal "activity"] }
]

def validPath (path : String) : Bool := routePolicy.accepts path

def pageTitle (path : String) : String :=
  match activeProject path with
  | some id => projectName id
  | none => if path == "/" then "Overview" else if path == "/tasks" then "My tasks"
      else if path == "/projects" then "Projects" else if path == "/activity" then "Activity"
      else "Page not found"

structure Editor where
  item : WorkItem
  title : Forms.EditingState
  description : Forms.EditingState
  due : Forms.EditingState
  isNew : Bool
  error : String := ""
  createUncertain : Bool := false

structure Model where
  workspace : Workspace := seed
  path : String := "/"
  today : String := ""
  loaded : Bool := false
  busy : Bool := false
  error : String := ""
  notice : String := ""
  query : Forms.EditingState := editState ""
  statusFilter : String := "all"
  priorityFilter : String := "all"
  assigneeFilter : String := "all"
  sort : String := "recent"
  layout : String := "list"
  sidebarOpen : Bool := false
  editor : Option Editor := none
  deleteCandidate : Option WorkItem := none
  undo : Option WorkItem := none
  pending : String := ""
  pendingItem : Option WorkItem := none

abbrev effects := Web.Http.effects

inductive Msg where
  | navigate (path : String)
  | searchInput (input : Forms.Input)
  | setStatusFilter (value : String)
  | setPriorityFilter (value : String)
  | setAssigneeFilter (value : String)
  | setSort (value : String)
  | setLayout (value : String)
  | clearFilters
  | toggleSidebar
  | dismissNotice
  | reload
  | loaded (workspace : Workspace)
  | failed (error : String)
  | newTask
  | openTask (id : Nat)
  | cancelEditor
  | editTitle (input : Forms.Input)
  | editDescription (input : Forms.Input)
  | editDue (input : Forms.Input)
  | editProject (value : String)
  | editStatus (value : String)
  | editPriority (value : String)
  | editAssignee (value : String)
  | save
  | toggleComplete (id : Nat)
  | requestDelete (id : Nat)
  | cancelDelete
  | confirmDelete
  | undoDelete

def pageItems (model : Model) : List WorkItem :=
  model.workspace.items.filter fun item =>
    match activeProject model.path with
    | some id => item.project == id
    | none => if model.path == "/tasks" then item.assignee == "Maya" else true

def priorityRank (value : String) : Nat := if value == "high" then 0 else if value == "medium" then 1 else 2

def filteredItems (model : Model) : List WorkItem :=
  let query := (editingText model.query).trimAscii.toString.toLower
  let items := (pageItems model).filter fun item =>
    (query.isEmpty || ((item.title ++ " " ++ item.description ++ " " ++ projectName item.project).toLower.splitOn query).length > 1) &&
    (model.statusFilter == "all" || item.status == model.statusFilter) &&
    (model.priorityFilter == "all" || item.priority == model.priorityFilter) &&
    (model.assigneeFilter == "all" || item.assignee == model.assigneeFilter)
  items.mergeSort fun a b =>
    if model.sort == "due" then
      if a.due.isEmpty then b.due.isEmpty else if b.due.isEmpty then true else a.due ≤ b.due
    else if model.sort == "priority" then priorityRank a.priority ≤ priorityRank b.priority
    else a.id ≥ b.id

def overdue (model : Model) (item : WorkItem) : Bool :=
  !item.due.isEmpty && item.due < model.today && item.status != "done"

end Web.Examples.Workspace
