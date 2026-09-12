import CompilerFixture.Program
import Compiler.Foreign
import Lean.Data.Json.FromToJson.Basic

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] =>
    let predecessorInputs : List Nat := [0, 1, 9007199254740993123456789]
    IO.FS.writeFile output
      (Lean.Json.mkObj [
        ("referenceValues", Lean.toJson (Web.Integration.CompilerFixture.referenceValues.map toString)),
        ("predecessors", Lean.toJson (predecessorInputs.map fun value =>
          [toString value, toString (Web.Integration.CompilerFixture.predecessor value)])),
        ("runtimeSymbols", Lean.toJson Web.Compiler.JavaScript.supportedForeignSymbols)]).compress
  | _ => throw (IO.userError "expected the native result output path")
