import Compiler.SourceMap
import Lean

open Web.Compiler.SourceMap

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

def main : IO Unit := do
  for (value, expected) in [(0, "A"), (1, "C"), (-1, "D"), (17, "iB"), (-10, "V"),
      (2147483647, "+/////D"), (-2147483648, "B")] do
    ensure ((vlq value).toOption == some expected) s!"VLQ mismatch at {value}"
  ensure (!(vlq 2147483648).isOk && !(vlq (-2147483649)).isOk) "Out-of-range VLQ accepted"
  let mapping : Mapping := ⟨0, 0, "first.lean", 0, 0, "first"⟩
  let encoded ← match encode "app.mjs" #[mapping, ⟨0, 5, "second.lean", 10, 2, "second"⟩,
      ⟨2, 0, "first.lean", 1, 0, "first"⟩] with
    | .ok value => pure value
    | .error message => throw (IO.userError message)
  let json ← match Lean.Json.parse encoded with
    | .ok value => pure value
    | .error message => throw (IO.userError message)
  ensure ((json.getObjValAs? String "mappings").toOption == some "AAAAA,KCUEC;;ADTFD")
    "Mappings did not reset generated columns or retain original deltas"
  ensure ((json.getObjValAs? (Array String) "sources").toOption == some #["first.lean", "second.lean"])
    "Sources are not deduplicated in first-use order"
  ensure (!(encode "app.mjs" #[mapping, mapping]).isOk) "Repeated generated positions accepted"
  ensure (!(encode "app.mjs" #[{ mapping with generatedLine := 1 }, mapping]).isOk)
    "Unordered generated lines accepted"
