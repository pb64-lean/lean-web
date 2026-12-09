import Wasm.Window
import Wasm.Dom

open Web

def main : IO Unit := do
  unless Wasm.Window.extensionName == "web.window" do
    throw (IO.userError "Unexpected window extension name")
  unless Wasm.Dom.click.name == "click" do
    throw (IO.userError "Unexpected click method name")
  let sub := Wasm.Window.hashChanges (fun h => h) (fun e => e)
  match sub.operation with
  | .extension "web.window" "hashchange" => pure ()
  | _ => throw (IO.userError "Unexpected hashChanges subscription source")
