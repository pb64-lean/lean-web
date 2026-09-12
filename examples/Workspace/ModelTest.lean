import Workspace.Model

namespace Web.Examples.Workspace.Test

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def expectOk (label : String) (value : Except String α) : IO α :=
  match value with
  | .ok result => pure result
  | .error message => throw <| IO.userError (label ++ ": " ++ message)

private def expectError (label : String) (value : Except String α) : IO Unit :=
  match value with
  | .error _ => pure ()
  | .ok _ => throw <| IO.userError (label ++ ": expected failure")

private def draft : WorkItem :=
  ⟨0, "Plan the usability session", "Invite five people and prepare a short discussion guide.",
    1, "backlog", "medium", "Maya", "2028-02-29"⟩

private def send (workspace : Workspace) (kind : String) (item : WorkItem)
    (revision : Option Nat := none) : IO (Except String Workspace) := do
  let text ← expectOk "encode command" (encodeCommand ⟨kind, revision.getD workspace.revision, item⟩)
  return applyCommand workspace text

def run : IO Unit := do
  let initialText ← expectOk "encode initial workspace" (encodeWorkspace seed)
  let initial ← expectOk "decode initial workspace" (decodeWorkspace initialText)
  assertEqual "initial workspace round trip" initial seed
  assertEqual "initial task count" initial.items.length 18
  assertEqual "initial next identity" initial.nextId 19
  for date in ["", "2028-02-29", "2000-02-29", "1900-02-28", "0001-01-01", "9999-12-31", "2026-04-30"] do
    assertEqual ("valid date " ++ date) (validDate date) true
  for date in ["2026-02-29", "1900-02-29", "2100-02-29", "0000-01-01", "2026-04-31", "2026-00-01", "2026-13-01", "2026-01-00", "2026-01-32", "2026-1-02", "2026-01-2", "2026-01-02 ", "26-01-02", "２０２６-01-02"] do
    assertEqual ("invalid date " ++ date) (validDate date) false
  for title in ["", " leading", "trailing ", "\t", "two\nlines", "with\ttab", String.ofList (List.replicate 121 'a')] do
    expectError "invalid title" (validateItem { draft with title })
  expectError "UTF-8 title limit" (validateItem { draft with title := String.ofList (List.replicate 41 '界') })
  expectError "description size limit" (validateItem { draft with description := String.ofList (List.replicate 2001 'a') })
  expectError "description control character" (validateItem { draft with description := "bad" ++ String.singleton (Char.ofNat 0) })
  expectError "invalid status" (validateItem { draft with status := "pending" })
  expectError "invalid priority" (validateItem { draft with priority := "urgent" })
  expectError "invalid project" (validateItem { draft with project := 4 })
  expectError "invalid assignee" (validateItem { draft with assignee := "Unknown" })
  let created ← expectOk "create task" (← send initial "create" { draft with id := 500 })
  assertEqual "creation allocates identity" (created.items.getLast?.map (·.id)) (some 19)
  assertEqual "creation advances identity" created.nextId 20
  assertEqual "creation advances revision" created.revision 1
  assertEqual "creation appends task" created.items.length 19
  assertEqual "creation adds activity" (created.activity.head?.map (·.id)) (some 1)
  let item := { draft with id := 19, title := "Test <labels> & escaped “quotes” 🦀", description := "Notes:\nBring a keyboard.\tTry touch.", status := "in-progress" }
  let updated ← expectOk "update task" (← send created "update" item)
  assertEqual "update retains identity allocation" updated.nextId 20
  assertEqual "update changes selected task" (updated.items.find? fun value => value.id == 19) (some item)
  assertEqual "update retains other tasks" (updated.items.filter fun value => value.id != 19) initial.items
  let updatedText ← expectOk "encode special characters" (encodeWorkspace updated)
  assertEqual "special characters round trip" (← expectOk "decode special characters" (decodeWorkspace updatedText)) updated
  let stale ← send updated "update" { item with title := "Conflicting edit" } (some 1)
  match stale with
  | .error message => assertEqual "stale revision is distinguishable" (message.startsWith "conflict:") true
  | .ok _ => throw <| IO.userError "stale revision was accepted"
  let removed ← expectOk "delete task" (← send updated "delete" { item with title := "Untrusted deletion title" })
  assertEqual "delete removes selected task" removed.items initial.items
  assertEqual "delete preserves identity allocation" removed.nextId 20
  assertEqual "deletion activity uses stored title" (removed.activity.head?.map (·.text)) (some ("Deleted “" ++ item.title ++ "”"))
  expectError "cannot update a deleted task" (← send removed "update" item)
  expectError "cannot delete twice" (← send removed "delete" item)
  let restored ← expectOk "restore task" (← send removed "restore" item)
  assertEqual "restore uses original identity" (restored.items.getLast?) (some item)
  assertEqual "restore preserves identity allocation" restored.nextId 20
  assertEqual "restore advances revision" restored.revision 4
  expectError "cannot restore an existing task" (← send restored "restore" item)
  expectError "cannot restore an unallocated task" (← send removed "restore" { item with id := 20 })
  expectError "cannot restore zero identity" (← send removed "restore" { item with id := 0 })
  expectError "unknown action" (← send restored "reset" item)
  expectError "malformed JSON" (applyCommand restored "{")
  expectError "unknown command field" (applyCommand restored "{\"kind\":\"delete\",\"expectedRevision\":\"4\",\"item\":{},\"extra\":true}")
  expectError "duplicate command field" (applyCommand restored "{\"kind\":\"delete\",\"kind\":\"create\"}")
  expectError "noncanonical revision" (applyCommand restored "{\"kind\":\"delete\",\"expectedRevision\":\"04\",\"item\":{}}")
  expectError "JSON size limit" (applyCommand restored (String.ofList (List.replicate 16385 ' ')))
  expectError "duplicate task identities" (encodeWorkspace { restored with items := item :: restored.items })
  expectError "zero task identity" (encodeWorkspace { restored with items := [draft] })
  expectError "unallocated task identity" (encodeWorkspace { restored with items := [{ item with id := 20 }] })
  expectError "duplicate activity IDs" (encodeWorkspace { restored with activity := [⟨1, "First"⟩, ⟨1, "Second"⟩] })
  expectError "future activity ID" (encodeWorkspace { restored with activity := [⟨5, "Future"⟩] })
  let full : Workspace := {
    revision := 0, nextId := maxItems + 1, activity := []
    items := (List.range maxItems).map fun index => { draft with id := index + 1 } }
  let _ ← expectOk "full workspace remains valid" (encodeWorkspace full)
  expectError "task limit on create" (← send full "create" draft)
  expectError "task limit on restore" (← send { full with nextId := maxItems + 2 } "restore" { draft with id := maxItems + 1 })
  expectError "revision exhaustion" (← send { initial with revision := maxIdentity - 1 } "create" draft)
  expectError "identity exhaustion" (← send { initial with nextId := maxIdentity - 1 } "create" draft)
  let mut history := restored
  for _ in [:40] do
    history ← expectOk "repeated edits" (← send history "update" item)
  assertEqual "activity stays bounded" history.activity.length 30
  assertEqual "activity starts with newest revision" (history.activity.head?.map (·.id)) (some history.revision)
  assertEqual "all later mutations advance revision" history.revision 44

end Web.Examples.Workspace.Test

def main : IO Unit := Web.Examples.Workspace.Test.run
