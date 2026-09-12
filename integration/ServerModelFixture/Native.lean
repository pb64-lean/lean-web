import Server.Test.Cases
import Lean.Data.Json

def main (arguments : List String) : IO Unit := do
  let [output] := arguments | throw (IO.userError "Expected an output path")
  IO.FS.writeFile output (Lean.toJson Web.Server.Test.values).compress
