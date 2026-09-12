import HydrationFixture.Program

open Web.Integration.HydrationFixture

def main (args : List String) : IO Unit := do
  let [path] := args | throw (IO.userError "Expected output path")
  let mut content := "<!doctype html><html><head><meta charset=\"utf-8\"><title>Hydration fixture</title></head><body>"
  for rootId in ["first", "second", "delayed", "foreign"] do
    let .ok (html, data) := renderParts rootId (rootId == "second") | throw (IO.userError "Rendering failed")
    content := content ++ html ++ "<script type=\"application/json\" data-envelope=\"" ++ rootId ++ "\">" ++ data ++ "</script>"
  IO.FS.writeFile path (content ++ "<script type=\"module\" src=\"main.mjs\"></script></body></html>")
