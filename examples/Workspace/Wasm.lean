import Workspace.Main
import Wasm.Application

namespace Web.Examples.Workspace.Wasm

def description := Web.Wasm.Application.description {
  component := Web.Examples.Workspace.component
  application := Web.Examples.Workspace.application
}

private abbrev Runtime := LeanWasm.Application.Runtime
    (ComponentState Props Model) Web.Wasm.Application.Environment
    (Web.Wasm.Application.Message Msg) String Web.Wasm.Application.ClientCommand

initialize runtime : IO.Ref (Option Runtime) ← IO.mkRef none

initialize runtimeReady : Unit ← do
  runtime.set (some (← LeanWasm.Application.Runtime.create description))

@[export lean_web_workspace_dispatch]
def dispatch (source : String) : IO String := do
  let some current ← runtime.get | throw (IO.userError "The Workspace runtime is unavailable")
  current.dispatch source

end Web.Examples.Workspace.Wasm
