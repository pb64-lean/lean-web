import Render.Native.Raw
import Render.Serialize

open Web Web.Render

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw <| IO.userError message

private def boundary (source : Html.Raw.Source) (host : String := "div") : Html Unit :=
  .raw { identity := "article", host := ⟨.html, host⟩, source, server := .render }

private def rendered (view : Html Unit) (options : Options := Native.options) : IO String :=
  match html view options with
  | .ok value => pure value
  | .error error => throw <| IO.userError error.code

def main : IO Unit := do
  let rich ← rendered (boundary (.deliberatelyTrusted "<em>Formatting</em><p>Text &amp; 🦊"))
  check (rich.contains "<em>Formatting</em><p>Text &amp; 🦊</p>") "Fragment parsing changed content"
  let attributes ← rendered (boundary (.deliberatelyTrusted "<strong data-content=\"\">Text</strong><input value=\"opaque\">"))
  check (attributes.contains "data-content=\"\"" && attributes.contains "value=\"opaque\"")
    "Unqualified HTML attributes acquired a namespace"
  let svg ← rendered (boundary (.deliberatelyTrusted "<svg viewBox=\"0 0 10 10\"><use xlink:href=\"#icon\"></use></svg>"))
  check (svg.contains "viewBox=\"0 0 10 10\"" && svg.contains "xlink:href=\"#icon\"")
    "SVG attribute namespaces changed"
  let escaped ← rendered (boundary (.deliberatelyTrusted "</div><strong>Contained</strong>"))
  check (escaped.endsWith "<div><strong>Contained</strong></div>") "A fragment escaped its host"
  let table ← rendered (boundary (.deliberatelyTrusted "<td>cell") "table")
  check (table.contains "<table><tbody><tr><td>cell</td></tr></tbody></table>")
    "Fragment parsing ignored the table context"
  let sanitize := fun (name input : String) =>
    if name == "article" then .ok ("<strong>" ++ escapeText input ++ "</strong>")
    else .error "unknown sanitizer"
  let sanitized := Native.options {} { sanitize }
  let content ← rendered (boundary (.sanitize "article" "</div><img onerror=alert(1)>")) sanitized
  check (content.contains "&lt;/div&gt;&lt;img onerror=alert(1)&gt;" && !content.contains "<img")
    "Sanitized content became active markup"
  for source in [Html.Raw.Source.deliberatelyTrusted "<script>alert(1)</script>",
      .deliberatelyTrusted "<img src=x onerror=alert(1)>",
      .deliberatelyTrusted "<a href='java&#x73;cript:alert(1)'>link</a>",
      .sanitize "unconfigured" "<strong>text</strong>"] do
    check (!(html (boundary source) Native.options).isOk) "Unsafe or unconfigured raw content was accepted"
  let nestedForm : Html Unit := .element ⟨.html, "form"⟩ [] [] [] [
    boundary (.deliberatelyTrusted "<form><input></form>")]
  check (!(html nestedForm Native.options).isOk) "Raw content violated its surrounding parser context"
  check (!(html (boundary (.deliberatelyTrusted "<div>block</div>") "p") Native.options).isOk)
    "Raw content closed its paragraph host"
  check (!(Native.parseFragment ⟨.html, "div"⟩ "long input" { maxBytes := 3 }).isOk)
    "Fragment input limit was ignored"
  check (!(Native.parseFragment ⟨.html, "div"⟩ "<b><i>deep</i></b>" { maxDepth := 1 }).isOk)
    "Fragment depth limit was ignored"
  check (!(Native.parseFragment ⟨.html, "div"⟩ "<b>x</b><i>y</i>" { maxNodes := 1 }).isOk)
    "Fragment node limit was ignored"
