import CapabilityFixture.Program
import Lean.Data.Json.Printer

def main (arguments : List String) : IO Unit := do
  let [output] := arguments | throw (IO.userError "expected an output path")
  IO.FS.writeFile output (Lean.Json.compress (.arr (Web.Integration.CapabilityFixture.nativeValues.map (Lean.Json.str ∘ toString))))
