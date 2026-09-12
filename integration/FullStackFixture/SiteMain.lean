import Server.Native.Server
import Server.Native.Site

open Web Server Server.Native Std Async

def main (arguments : List String) : IO Unit := do
  let directory :: limits := arguments | throw (IO.userError "Expected site artifact")
  let options ← match limits with
    | [] => pure ({} : SiteOptions)
    | [assets, total, manifest, response] => do
      let some assets := assets.toNat? | throw (IO.userError "Expected asset limit")
      let some total := total.toNat? | throw (IO.userError "Expected total byte limit")
      let some manifest := manifest.toNat? | throw (IO.userError "Expected manifest byte limit")
      let some response := response.toNat? | throw (IO.userError "Expected response byte limit")
      pure { maxAssets := assets, totalBytes := total, manifest := { maxBytes := manifest }, limits := { responseBytes := response } }
    | _ => throw (IO.userError "Expected four limits")
  let site ← Site.load ⟨directory⟩ options
  let handler : Handler := fun _ _ request =>
    pure (.ok (.full ((site.respond request).getD { status := 404 })))
  let server ← (serve (.v4 ⟨.ofParts 127 0 0 1, 0⟩) handler { limits := options.limits, security := ⟨"http://127.0.0.1", true⟩ }).block
  let output ← IO.getStdout
  output.putStrLn (toString server.address.port.toNat)
  output.flush
  let _ ← (← IO.getStdin).getLine
  server.stopAndWait.block
