import Workspace.Model

open Web.Examples.Workspace

def main (arguments : List String) : IO Unit := do
  let [destination] := arguments | throw <| IO.userError "Expected output path"
  let .ok text := encodeWorkspace seed | throw <| IO.userError "Invalid initial workspace"
  IO.FS.writeFile destination text
