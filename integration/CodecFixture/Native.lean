import CodecFixture.Program
import Lean.Data.Json

def main (arguments : List String) : IO Unit := do
  let [output] := arguments | throw (IO.userError "Expected an output path")
  let cases := Web.Integration.CodecFixture.corpus.map fun input =>
    Lean.Json.mkObj [("input", Lean.toJson input),
      ("result", Lean.toJson (Web.Integration.CodecFixture.inspect input))]
  IO.FS.writeFile output (Lean.Json.arr cases).compress
