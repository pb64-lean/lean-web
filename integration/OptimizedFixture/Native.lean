import OptimizedFixture.Program
import Lean.Data.Json.FromToJson.Basic

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] => IO.FS.writeFile output (Lean.toJson Web.Integration.OptimizedFixture.resultValues).compress
  | _ => throw <| IO.userError "expected the native result output path"
