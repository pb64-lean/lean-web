import Workspace.Wasm

namespace Web.Examples.Workspace.WasmTest

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def exampleProps : Props := ⟨"/projects/1", "2026-09-13"⟩

private def ready : ComponentState Props Model := {
  props := exampleProps
  state := {
    workspace := seed
    path := exampleProps.path
    today := exampleProps.today
    loaded := true
  }
}

def run : IO Unit := do
  let listText ← IO.ofExcept (Web.Wasm.encodeViewText (appView ready))
  ensure ((listText.splitOn "task-table").length > 1)
    "The initial Wasm view omitted the task table"
  let transition := appUpdate ready (.setLayout "board")
  ensure (transition.outputs == ["layout:board"])
    "The board transition omitted its browser command"
  let boardText ← IO.ofExcept (Web.Wasm.encodeViewText (appView transition.state))
  ensure ((boardText.splitOn "board-column").length > 1)
    "The board Wasm view omitted its columns"

end Web.Examples.Workspace.WasmTest

def main : IO Unit := Web.Examples.Workspace.WasmTest.run
