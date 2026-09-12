import Compiler.Pinned
import Browser.Html
import Lean.Data.Json

def main : IO Unit := do
  match Web.Compiler.Pinned.validateHost with
  | .error mismatch => throw (IO.userError (Web.Compiler.IntakeFailure.profile mismatch).message)
  | .ok () => pure ()
  let profile := Web.Compiler.Pinned.browserProfile
  IO.println (Lean.Json.mkObj [
    ("target", .str profile.domain.label),
    ("leanRevision", .str Lean.githash),
    ("leanVersion", .str Lean.versionString),
    ("runtimeAbi", Lean.toJson profile.runtimeAbi),
    ("wordBits", Lean.toJson System.Platform.numBits),
    ("viewFormat", Lean.toJson Web.Browser.browserViewFormat)]).compress
