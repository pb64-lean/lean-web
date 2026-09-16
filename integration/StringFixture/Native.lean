import StringFixture.Program
import Lean.Data.Json.FromToJson.Basic

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] =>
    IO.FS.writeFile output
      (Lean.Json.mkObj [
        ("hashInputs", Lean.toJson Web.Integration.StringFixture.hashInputs),
        ("hashes", Lean.toJson Web.Integration.StringFixture.hashResults),
        ("copies", Lean.toJson (Web.Integration.StringFixture.copyResults.map (·.map UInt8.toNat))),
        ("bytes", Lean.toJson Web.Integration.StringFixture.byteResults),
        ("slices", Lean.toJson Web.Integration.StringFixture.sliceResults),
        ("extractionInputs", Lean.toJson (Web.Integration.StringFixture.extractionInputs.map fun (text, start, stop) =>
          [text, toString start, toString stop])),
        ("rawExtractions", Lean.toJson Web.Integration.StringFixture.rawExtractionResults),
        ("checkedExtractions", Lean.toJson Web.Integration.StringFixture.checkedExtractionResults)]).compress
  | _ => throw (IO.userError "expected the native result output path")
