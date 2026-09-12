import Html.RawTheorems

open Web

def main : IO Unit := do
  let boundary : Html.Raw.Boundary := {
    identity := "article", source := .sanitize "article" "<strong>text</strong>" }
  unless (Html.raw (Msg := Unit) boundary).validate.isEmpty do
    throw (IO.userError "A configured raw boundary must be valid")
  unless ({ boundary with host := ⟨.custom "http://www.w3.org/1999/xhtml", "div"⟩ }).valid do
    throw (IO.userError "The HTML namespace URI must identify an HTML container")
  for tag in ["input", "img", "textarea", "title", "script", "style", "template", "select", "custom-tag"] do
    if ({ boundary with host := ⟨.html, tag⟩ }).valid then
      throw (IO.userError s!"Unsupported raw host accepted: {tag}")
  for space in [Html.Namespace.svg, .mathml, .custom "urn:custom"] do
    if ({ boundary with host := ⟨space, "div"⟩ }).valid then
      throw (IO.userError "Unsupported raw namespace accepted")
  if ({ boundary with identity := "" }).valid ||
      ({ boundary with source := .sanitize "" "input" }).valid then
    throw (IO.userError "A raw boundary needs nonempty identities")
  let unsafeHost := { boundary with attributes := [.text ⟨none, "onclick"⟩ (some "run()")] }
  if (Html.raw (Msg := Unit) unsafeHost).validate.isEmpty then
    throw (IO.userError "Raw markup must not relax host attribute validation")
  unless (Html.raw (Msg := Unit) boundary).interpret.textContent == "" do
    throw (IO.userError "Raw descendants must stay opaque")
