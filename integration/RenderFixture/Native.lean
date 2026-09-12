import RenderFixture.Program

def main (args : List String) : IO Unit := do
  let [input, route] := args | throw (IO.userError "Expected input JSON path and canonical route")
  let bytes ← IO.FS.readBinFile input
  let some text := String.fromUTF8? bytes | throw (IO.userError "Input is not UTF-8")
  match Web.Integration.RenderFixture.renderInput text route with
  | .error error => throw (IO.userError error)
  | .ok output => (← IO.getStdout).putStr output
