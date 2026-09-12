import CompilerFixture.Program
import Compiler.Foreign
import Lean.Data.Json.FromToJson.Basic

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] =>
    IO.FS.writeFile output
      (Lean.Json.mkObj [
        ("referenceValues", Lean.toJson (Web.Integration.CompilerFixture.referenceValues.map toString)),
        ("runtimeSymbols", Lean.toJson Web.Compiler.JavaScript.supportedForeignSymbols)]).compress
  | _ => throw (IO.userError "expected the native result output path")
