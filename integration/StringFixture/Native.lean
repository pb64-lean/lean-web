import StringFixture.Program
import Lean.Data.Json.FromToJson.Basic

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] =>
    IO.FS.writeFile output
      (Lean.Json.mkObj [
        ("bytes", Lean.toJson Web.Integration.StringFixture.byteResults),
        ("slices", Lean.toJson Web.Integration.StringFixture.sliceResults)]).compress
  | _ => throw (IO.userError "expected the native result output path")
