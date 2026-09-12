import RawHtmlFixture.Program

def main (args : List String) : IO Unit := do
  let [path] := args | throw (IO.userError "Expected output path")
  let mut page := "<!doctype html><html><head><meta charset=\"utf-8\"><title>Raw HTML fixture</title></head><body>"
  for rootId in ["first", "delayed", "failed"] do
    let .ok (html, data) := Web.Integration.RawHtmlFixture.renderParts rootId
      | throw (IO.userError "Rendering failed")
    page := page ++ html ++ "<script type=\"application/json\" data-envelope=\"" ++ rootId ++ "\">" ++ data ++ "</script>"
  IO.FS.writeFile path (page ++ "<div id=\"fresh\"></div><script type=\"module\" src=\"main.mjs\"></script></body></html>")
