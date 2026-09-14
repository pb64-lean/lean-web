import Workspace.Main

namespace Web.Examples.Workspace.MainTest

private def equal [DecidableEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual = expected do throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private def key (value : String) : Browser.Application.Keyboard :=
  ⟨value, false, false, false, false, false, false, false⟩

private def actionNames (result : Browser.Application.KeyboardResult Msg) : Array String :=
  result.commands.map fun command => match command with
    | .send .newTask => "new"
    | .send .cancelEditor => "close-editor"
    | .send .cancelDelete => "close-delete"
    | .focus selector => selector
    | _ => "unexpected"

def run : IO Unit := do
  let model : Model := { loaded := true }
  let some item := seed.items.head? | throw <| IO.userError "Fixture requires a task"
  let editor := { model with editor := some (makeEditor item false) }
  let nested := { editor with deleteCandidate := some item }
  equal "local date formatting" (environmentProps ⟨"/tasks", 2028, 2, 9⟩).today "2028-02-09"
  equal "route props omit the query" (environmentProps ⟨"/projects/2?panel=tasks", 2028, 2, 9⟩).path "/projects/2"
  equal "route title is derived from state" (presentation { model with path := "/projects/2" }).title "Mobile app · Harbor"
  equal "closed presentation" (presentation model).dialogs.size 0
  equal "nested dialog order" ((presentation nested).dialogs.map (·.key)) #["editor", "delete"]
  equal "new task shortcut" (actionNames (keyboard model (key "n"))) #["new"]
  equal "uppercase new task shortcut" (actionNames (keyboard model (key "N"))) #["new"]
  equal "new task shortcut prevents browser default" (keyboard model (key "n")).preventDefault true
  equal "editing does not trigger shortcut" (actionNames (keyboard model { key "n" with editing := true })) #[]
  equal "composition does not trigger shortcut" (actionNames (keyboard model { key "n" with composing := true })) #[]
  equal "repeat does not create another editor" (actionNames (keyboard model { key "n" with repeated := true })) #[]
  equal "control search works within inputs" (actionNames (keyboard model { key "k" with control := true, editing := true })) #["#global-search"]
  equal "meta search works within inputs" (actionNames (keyboard model { key "K" with metaKey := true, editing := true })) #["#global-search"]
  equal "dialog suppresses search shortcut" (actionNames (keyboard editor { key "k" with control := true })) #[]
  equal "escape closes top dialog" (actionNames (keyboard nested (key "Escape"))) #["close-delete"]
  equal "escape closes editor" (actionNames (keyboard editor (key "Escape"))) #["close-editor"]
  equal "escape blocks propagation" (keyboard nested (key "Escape")).stopPropagation true
  equal "escape prevents browser default" (keyboard nested (key "Escape")).preventDefault true
  equal "invalid stored preference ignored" (application.restorePreference "harbor.layout" (some "broken")).size 0
  equal "foreign preference ignored" (application.restorePreference "other" (some "board")).size 0
  equal "board preference restored" ((application.restorePreference "harbor.layout" (some "board")).map fun message =>
    match message with | .setLayout value => value | _ => "unexpected") #["board"]
  let current : ComponentState Props Model := ⟨⟨"/", "2028-02-09"⟩, model⟩
  equal "application dispatch uses its keyboard rules"
    (actionNames (Browser.Application.onKeyboard application current (key "n"))) #["new"]
  equal "navigation output becomes typed host command" ((application.output current "route:/tasks").map Browser.Application.commandKind) #["navigate"]
  equal "preference key owned by Lean" ((application.output current "layout:board").map Browser.Application.commandFirst) #["harbor.layout"]

end Web.Examples.Workspace.MainTest

def main : IO Unit := Web.Examples.Workspace.MainTest.run
