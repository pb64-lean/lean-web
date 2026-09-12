import Codec.Model

namespace Web.Examples.Workspace

structure WorkItem where
  id : Nat
  title : String
  description : String
  project : Nat
  status : String
  priority : String
  assignee : String
  due : String
  deriving BEq, DecidableEq, Repr

structure Activity where
  id : Nat
  text : String
  deriving BEq, DecidableEq, Repr

structure Workspace where
  revision : Nat
  nextId : Nat
  items : List WorkItem
  activity : List Activity
  deriving BEq, DecidableEq, Repr

structure SaveRequest where
  kind : String
  expectedRevision : Nat
  item : WorkItem
  deriving BEq, DecidableEq, Repr

def maxItems : Nat := 200

def maxIdentity : Nat := 1000000000

def workspaceLimits : Codec.Limits := { maxBytes := 4194304 }

def validDate (date : String) : Bool :=
  if date.isEmpty then true
  else match date.splitOn "-" with
  | [yearText, monthText, dayText] =>
    if yearText.length != 4 || monthText.length != 2 || dayText.length != 2 ||
        !(yearText ++ monthText ++ dayText).toList.all Char.isDigit then false
    else match yearText.toNat?, monthText.toNat?, dayText.toNat? with
    | some year, some month, some day =>
      let leap := year % 400 == 0 || (year % 4 == 0 && year % 100 != 0)
      let days := if month == 2 then (if leap then 29 else 28)
        else if [4, 6, 9, 11].contains month then 30 else 31
      year > 0 && month > 0 && month ≤ 12 && day > 0 && day ≤ days
    | _, _, _ => false
  | _ => false

private def safeText (text : String) : Bool :=
  text.toList.all fun character => character.toNat ≥ 32 || character == '\n' || character == '\t'

def validateItem (item : WorkItem) : Except String Unit := do
  if item.id ≥ maxIdentity then throw "Task ID is out of range."
  if item.title.isEmpty || item.title.utf8ByteSize > 120 || item.title.trimAscii.toString != item.title then
    throw "Use a task title of 1–120 bytes without surrounding spaces."
  if !safeText item.title || item.title.contains '\n' || item.title.contains '\t' then
    throw "Task titles must fit on one line."
  if item.description.utf8ByteSize > 2000 || !safeText item.description then
    throw "Use a description of at most 2000 bytes."
  if ![1, 2, 3].contains item.project then throw "Choose a project."
  if !["backlog", "in-progress", "review", "done"].contains item.status then throw "Choose a task status."
  if !["low", "medium", "high"].contains item.priority then throw "Choose a priority."
  if !["Maya", "Alex", "Sam", "Jules"].contains item.assignee then throw "Choose an assignee."
  if !validDate item.due then throw "Use a valid calendar date in YYYY-MM-DD format."

def validateWorkspace (workspace : Workspace) : Except String Unit := do
  if workspace.revision ≥ maxIdentity then throw "Workspace revision is out of range."
  if workspace.nextId == 0 || workspace.nextId ≥ maxIdentity then throw "Next task ID is out of range."
  if workspace.items.length > maxItems then throw "A workspace supports at most 200 tasks."
  let mut seen := []
  for item in workspace.items do
    validateItem item
    if item.id == 0 || item.id ≥ workspace.nextId then throw "Task ID does not belong to this workspace."
    if seen.contains item.id then throw "Task IDs must be unique."
    seen := item.id :: seen
  if workspace.activity.length > 30 then throw "The activity list is too long."
  let mut activityIds := []
  for entry in workspace.activity do
    if entry.id > workspace.revision || activityIds.contains entry.id then throw "Invalid activity ID."
    if entry.text.isEmpty || entry.text.utf8ByteSize > 240 || !safeText entry.text then
      throw "Invalid activity text."
    activityIds := entry.id :: activityIds

private def codecError (message : String) : Codec.Error :=
  { kind := .invalidValue message }

private def errorMessage (error : Codec.Error) : String :=
  match error.kind with
  | .invalidValue message => message
  | .missingField name => "Missing field: " ++ name ++ "."
  | .unknownField name => "Unexpected field: " ++ name ++ "."
  | .duplicateField name => "Duplicate field: " ++ name ++ "."
  | .expected name => "Expected " ++ name ++ "."
  | _ => "Invalid or oversized JSON input."

def workItemCodec : Codec WorkItem where
  encode item := .object [
    ("id", Codec.natString.encode item.id), ("title", .string item.title),
    ("description", .string item.description), ("project", Codec.natString.encode item.project),
    ("status", .string item.status), ("priority", .string item.priority),
    ("assignee", .string item.assignee), ("due", .string item.due)]
  decode value := do
    let fields ← Codec.objectFields ["id", "title", "description", "project", "status", "priority", "assignee", "due"] value
    let item : WorkItem := {
      id := ← Codec.requiredField "id" Codec.natString fields
      title := ← Codec.requiredField "title" Codec.string fields
      description := ← Codec.requiredField "description" Codec.string fields
      project := ← Codec.requiredField "project" Codec.natString fields
      status := ← Codec.requiredField "status" Codec.string fields
      priority := ← Codec.requiredField "priority" Codec.string fields
      assignee := ← Codec.requiredField "assignee" Codec.string fields
      due := ← Codec.requiredField "due" Codec.string fields }
    (validateItem item).mapError codecError
    return item

def activityCodec : Codec Activity where
  encode entry := .object [("id", Codec.natString.encode entry.id), ("text", .string entry.text)]
  decode value := do
    let fields ← Codec.objectFields ["id", "text"] value
    return {
      id := ← Codec.requiredField "id" Codec.natString fields
      text := ← Codec.requiredField "text" Codec.string fields }

def workspaceCodec : Codec Workspace where
  encode workspace := .object [
    ("revision", Codec.natString.encode workspace.revision),
    ("nextId", Codec.natString.encode workspace.nextId),
    ("items", (Codec.list workItemCodec).encode workspace.items),
    ("activity", (Codec.list activityCodec).encode workspace.activity)]
  decode value := do
    let fields ← Codec.objectFields ["revision", "nextId", "items", "activity"] value
    let workspace : Workspace := {
      revision := ← Codec.requiredField "revision" Codec.natString fields
      nextId := ← Codec.requiredField "nextId" Codec.natString fields
      items := ← Codec.requiredField "items" (Codec.list workItemCodec) fields
      activity := ← Codec.requiredField "activity" (Codec.list activityCodec) fields }
    (validateWorkspace workspace).mapError codecError
    return workspace

def commandCodec : Codec SaveRequest where
  encode command := .object [
    ("kind", .string command.kind), ("expectedRevision", Codec.natString.encode command.expectedRevision),
    ("item", workItemCodec.encode command.item)]
  decode value := do
    let fields ← Codec.objectFields ["kind", "expectedRevision", "item"] value
    let command : SaveRequest := {
      kind := ← Codec.requiredField "kind" Codec.string fields
      expectedRevision := ← Codec.requiredField "expectedRevision" Codec.natString fields
      item := ← Codec.requiredField "item" workItemCodec fields }
    if !["create", "update", "delete", "restore"].contains command.kind then
      throw (codecError "Unknown workspace action.")
    return command

def encodeWorkspace (workspace : Workspace) : Except String String := do
  validateWorkspace workspace
  (Codec.encodeText workspaceCodec workspace workspaceLimits).mapError errorMessage

def decodeWorkspace (text : String) : Except String Workspace :=
  (Codec.decodeText workspaceCodec text workspaceLimits).mapError errorMessage

def encodeCommand (command : SaveRequest) : Except String String :=
  (Codec.encodeText commandCodec command).mapError errorMessage

private def finish (workspace : Workspace) (items : List WorkItem) (nextId : Nat)
    (message : String) : Except String Workspace := do
  let changed : Workspace := {
    revision := workspace.revision + 1, nextId, items
    activity := ({ id := workspace.revision + 1, text := message } :: workspace.activity).take 30 }
  validateWorkspace changed
  return changed

def apply (workspace : Workspace) (command : SaveRequest) : Except String Workspace := do
  validateWorkspace workspace
  validateItem command.item
  if command.expectedRevision != workspace.revision then
    throw "conflict: This workspace changed in another browser. Refresh and try again."
  let item := command.item
  if command.kind == "create" then
    if workspace.items.length ≥ maxItems then throw "A workspace supports at most 200 tasks."
    finish workspace (workspace.items ++ [{ item with id := workspace.nextId }]) (workspace.nextId + 1)
      ("Created “" ++ item.title ++ "”")
  else if command.kind == "update" then
    if !(workspace.items.any fun current => current.id == item.id) then throw "This task no longer exists."
    finish workspace (workspace.items.map fun current => if current.id == item.id then item else current)
      workspace.nextId ("Updated “" ++ item.title ++ "”")
  else if command.kind == "delete" then
    let some existing := workspace.items.find? (fun current => current.id == item.id)
      | throw "This task no longer exists."
    finish workspace (workspace.items.filter fun current => current.id != item.id)
      workspace.nextId ("Deleted “" ++ existing.title ++ "”")
  else if command.kind == "restore" then
    if workspace.items.length ≥ maxItems then throw "A workspace supports at most 200 tasks."
    if item.id == 0 || item.id ≥ workspace.nextId || workspace.items.any (fun current => current.id == item.id) then
      throw "This task cannot be restored."
    finish workspace (workspace.items ++ [item]) workspace.nextId ("Restored “" ++ item.title ++ "”")
  else throw "Unknown workspace action."

def applyCommand (workspace : Workspace) (text : String) : Except String Workspace := do
  let command ← (Codec.decodeText commandCodec text { maxBytes := 16384 }).mapError errorMessage
  apply workspace command

def seed : Workspace := {
  revision := 0, nextId := 19
  items := [
    ⟨1, "Map the customer journey", "Connect interview findings to the moments that matter on our website. Share a journey map with the team.", 1, "done", "high", "Maya", "2026-09-08"⟩,
    ⟨2, "Explore homepage directions", "Develop two visual directions for the homepage, including the hero and product story.", 1, "in-progress", "high", "Alex", "2026-09-16"⟩,
    ⟨3, "Write the product story", "Draft concise copy that explains the product, who it is for, and why it matters.", 1, "review", "medium", "Jules", "2026-09-14"⟩,
    ⟨4, "Build the pricing comparison", "Design a clear comparison of plan features and make the recommended plan easy to find.", 1, "backlog", "medium", "Sam", "2026-09-21"⟩,
    ⟨5, "Test mobile navigation", "Check the navigation with a keyboard, screen reader, and touch input at narrow widths.", 1, "in-progress", "high", "Sam", "2026-09-17"⟩,
    ⟨6, "Prepare launch checklist", "Bring together content, analytics, redirects, and final launch checks.", 1, "backlog", "low", "Maya", "2026-09-25"⟩,
    ⟨7, "Simplify first-time setup", "Reduce the setup flow to the essentials and explain the value before requesting permissions.", 2, "in-progress", "high", "Maya", "2026-09-18"⟩,
    ⟨8, "Sketch the activity feed", "Explore how updates can stay useful without overwhelming people with notifications.", 2, "backlog", "medium", "Alex", "2026-09-23"⟩,
    ⟨9, "Review empty states", "Give each empty screen a helpful explanation and a clear next action.", 2, "review", "medium", "Jules", "2026-09-15"⟩,
    ⟨10, "Improve offline feedback", "Show when changes are waiting to sync and explain how conflicts are resolved.", 2, "backlog", "high", "Sam", "2026-09-24"⟩,
    ⟨11, "Test quick-add interactions", "Compare a bottom sheet and an inline form for adding a task with one hand.", 2, "done", "medium", "Alex", "2026-09-10"⟩,
    ⟨12, "Refine notification settings", "Group notification preferences by purpose and make quiet hours easy to configure.", 2, "backlog", "low", "Jules", ""⟩,
    ⟨13, "Define semantic color tokens", "Name colors by purpose and check text contrast in both light and dark themes.", 3, "done", "high", "Alex", "2026-09-09"⟩,
    ⟨14, "Document button states", "Cover hover, focus, pressed, loading, and disabled states with usage examples.", 3, "review", "medium", "Sam", "2026-09-16"⟩,
    ⟨15, "Design the form field family", "Align labels, help text, validation feedback, and keyboard behavior across field types.", 3, "in-progress", "high", "Maya", "2026-09-19"⟩,
    ⟨16, "Add spacing guidelines", "Explain the spacing scale with practical examples for page and component layouts.", 3, "backlog", "low", "Jules", "2026-09-22"⟩,
    ⟨17, "Check dialog focus behavior", "Verify initial focus, keyboard containment, Escape dismissal, and focus restoration.", 3, "in-progress", "high", "Sam", "2026-09-18"⟩,
    ⟨18, "Publish icon library", "Prepare consistent icon names, sizes, and accessible usage guidance.", 3, "backlog", "medium", "Alex", "2026-09-28"⟩]
  activity := [⟨0, "Welcome to the shared workspace"⟩] }

end Web.Examples.Workspace
