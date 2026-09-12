import HydrationFixture.Program

def main (args : List String) : IO Unit := do
  let [template, destination] := args | throw (IO.userError "Expected template and output paths")
  let source ← IO.FS.readFile template
  let mut roots := ""
  for identity in ["island-a", "island-b", "island-c"] do
    let .ok (html, data) := Web.Integration.HydrationFixture.renderParts identity (identity == "island-c")
      | throw (IO.userError "SSR workload rendering failed")
    roots := roots ++ html ++ "<script type=\"application/json\" data-web-envelope=\"" ++ identity ++ "\">" ++ data ++ "</script>"
  IO.FS.writeFile destination (source.replace "@@ROOTS@@" roots)
