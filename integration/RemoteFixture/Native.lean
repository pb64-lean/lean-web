import RemoteFixture.Program
import Lean.Data.Json

def main (args : List String) : IO Unit := do
  let [path] := args | throw (IO.userError "expected output path")
  IO.FS.writeFile path (Lean.toJson Web.Integration.RemoteFixture.corpusResults).compress
