import Html.ModelTheorems
import Html.Map

namespace Web.Html.Test

private def assertEqual [DecidableEq α] [Repr α] (label : String) (actual expected : α) :
    IO Unit :=
  unless actual = expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

private inductive Message where
  | edit (value : String) (selection : Option Selection) (composing : Bool)
  | click (button : Int)
  deriving DecidableEq, Repr

private def input : EventBinding Message where
  eventType := .input
  handle := fun payload => some (.edit payload.value payload.selection payload.composing)

private def click : EventBinding Message where
  eventType := .click
  policy := { preventDefault := true }
  handle := fun payload => some (.click payload.button)

private def foreignBoundary : ForeignBoundary :=
  { identity := "editor", adapter := "editor-module", host := ⟨.html, "section"⟩ }

private def duplicate : Html Message :=
  .keyed "rows" [("same", .text "a"), ("same", .text "b")]

private def page (active : Bool) : Html Message :=
  .element ⟨.svg, "svg"⟩ [] [] [] [
    .element ⟨.svg, "foreignObject"⟩ [] [] [] [
      .element ⟨.html, "input"⟩
        [.text ⟨none, "value"⟩ (some "initial"), .boolean ⟨none, "disabled"⟩ false]
        [.value "draft", .checked true] [input, click] []],
    .conditional "panel" active
      (.component ⟨"content", "Panel", "one"⟩
        (.fragment [.text "<literal>", .foreign foreignBoundary])) duplicate]

def run : IO Unit := do
  assertEqual "active branch validation" (validate (page true)) []
  assertEqual "inactive duplicate becomes active" (validate (page false))
    [⟨["panel", "rows"], .duplicateKey "rows" "same"⟩]
  assertEqual "literal text and foreign opacity" (interpret (page true)).textContent "<literal>"
  assertEqual "keyed text order" (interpret (page false)).textContent "ab"
  let selection : Selection := ⟨⟨1⟩, ⟨3⟩, .backward⟩
  let payload : InputData :=
    { facts := { trusted := true }, value := "a😀b", inputType := "insertCompositionText",
      composing := true, selection := some selection }
  assertEqual "typed input snapshot" (input.handle payload)
    (some (.edit "a😀b" (some selection) true))
  assertEqual "mapped typed input" ((input.map (fun _ => "edited")).handle payload)
    (some "edited")
  assertEqual "mapped branch validation" ((page false).map (fun _ => "event")).validate
    (page false).validate
  assertEqual "mapped boundary text" ((page true).map (fun _ => "event")).interpret.textContent
    "<literal>"
  match ((page true).map (fun _ => "event")).interpret with
  | .element _ _ _ _ [.element _ _ _ _ [.element _ _ _ (first :: _) []], _] =>
    match first with
    | ⟨.input, policy, handle, _, _⟩ =>
      assertEqual "mapped event policy" policy input.policy
      assertEqual "mapped tree event" (handle payload) (some "event")
    | _ => throw <| IO.userError "mapped input event type changed"
  | _ => throw <| IO.userError "mapped tree structure changed"
  let invalid : EventBinding Message := { click with policy := { passive := true, preventDefault := true } }
  let invalidElement : Html Message := .element ⟨.html, "button"⟩ [] [] [invalid] []
  assertEqual "passive cancellation rejection" (validate invalidElement)
    [⟨[], .passiveCancellation ⟨.html, "button"⟩ .click⟩]
  let emptyControl : Html Message := .control {
    identity := ""
    state := { snapshot := { draft := .text "" } }
    handle := fun _ => none
  } (.element ⟨.html, "input"⟩ [] [] [] [])
  assertEqual "empty control identity rejection" emptyControl.validate
    [⟨[], .invalidControl ""⟩]
  match interpret (page true) with
  | .element outer _ _ _ [.element inner _ _ _ [.element controlName attributes properties events []], _] =>
    assertEqual "outer namespace" outer.space .svg
    assertEqual "foreignObject namespace" inner.space .svg
    assertEqual "nested HTML namespace" controlName.space .html
    assertEqual "attribute presence" (attributes.map Attribute.serializedValue) [some "initial", none]
    assertEqual "live properties remain distinct" properties [.value "draft", .checked true]
    assertEqual "listeners retained" events.length 2
  | _ => throw <| IO.userError "unexpected namespaced tree"
  assertEqual "distinct keyed siblings" (firstDuplicate ["a", "b", "c"]) none
  assertEqual "duplicate key location" (firstDuplicate ["a", "b", "c", "b"]) (some "b")
  assertEqual "earliest repeated key, not earliest second occurrence" (firstDuplicate ["a", "b", "b", "a"]) (some "a")
  let wideKeys := (List.range 4096).map toString
  assertEqual "wide distinct keyed siblings" (firstDuplicate wideKeys) none
  assertEqual "wide repeated key" (firstDuplicate (wideKeys ++ ["2048"])) (some "2048")
  let resource := "web-resource:0123456789abcdef0123456789abcdef"
  assertEqual "browser resource syntax" (allowsUrlScheme resource) true
  assertEqual "server resource URL exclusion" (allowsUrlScheme resource (runtimeUrls := false)) false
  for value in ["web-resource:", "web-resource:0123456789abcdef0123456789abcdeg",
      " web-resource:0123456789abcdef0123456789abcdef",
      "web-resource:0123456789abcdef0123456789abcdef/path"] do
    assertEqual "malformed browser resource exclusion" (allowsUrlScheme value) false
  for value in ["javascript:alert(1)", " \tJaVa\nScRiPt:alert(1)", "data:text/html,<script>", "blob:https://example.test/id"] do
    assertEqual "active URL scheme is excluded" (allowsUrlScheme value) false
  for value in ["/projects/42", "../draft", "#part", "?next=javascript:ignored", "https://example.test/", "mailto:user@example.test", "tel:+12025550123",
      "1:2", "2026-09-11:report", "a b:c", ":name", "é:part", "https\\relative:part"] do
    assertEqual "ordinary URL references remain available" (allowsUrlScheme value) true
  for value in ["https+extra:part", "custom.name:part", "custom-name:part", "custom1:part"] do
    assertEqual "valid unsupported scheme prefixes are excluded" (allowsUrlScheme value) false
  for value in ["refresh", " \tReFrEsH\n", " refresh ", "　refresh　"] do
    let attributeMeta : Html Message := .element ⟨.html, "meta"⟩
      [.text ⟨none, "http-equiv"⟩ (some value)] [] [] []
    let propertyMeta : Html Message := .element ⟨.html, "meta"⟩ []
      [.customText "httpEquiv" value] [] []
    assertEqual "refresh attribute whitespace is checked" attributeMeta.validate
      [⟨[], .content (.activeElement "meta")⟩]
    assertEqual "refresh property whitespace is checked" propertyMeta.validate
      [⟨[], .content (.activeElement "meta")⟩]
  let duplicateMeta : Html Message := .element ⟨.html, "meta"⟩
    [.text ⟨none, "http-equiv"⟩ (some "content-type"),
      .text ⟨none, "HTTP-EQUIV"⟩ (some "refresh")] [] [] []
  assertEqual "every refresh attribute is checked" duplicateMeta.validate
    [⟨[], .content (.activeElement "meta")⟩]
  for field in ["srcset", "imagesrcset"] do
    for value in ["https://example.test/a,b:c.png 1x, /large.png 2x",
        "/a.png, /b.png", "/a.png,,\t/b.png 2x",
        ", , /a.png descriptor(unused,javascript:ignored), /b.png 2x",
        "/a.png ((ignored), /b.png 2x", "/a.png (unterminated, javascript:ignored"] do
      assertEqual "srcset URL tokens preserve internal commas" (contentIssues ⟨.html, "img"⟩
        [.text ⟨none, field⟩ (some value)] [.customText field value]) []
    for value in ["/a.png 1x, javascript:alert(1) 2x", "/a.png, javascript:alert(1)",
        "/a.png,, \tjavascript:alert(1)", "/a.png calc(a,b), javascript:alert(1)",
        "/a.png ((a), javascript:alert(1)", "/a.png 1x,, JaVaScript:alert(1)"] do
      assertEqual "later srcset candidates cannot hide executable schemes"
        (contentIssues ⟨.html, "img"⟩ [.text ⟨none, field⟩ (some value)] [.customText field value])
        [.unsupportedUrl field, .unsupportedUrl field]
  let script : Html Message := .element ⟨.html, "script"⟩ [] [] [] [.text "alert(1)"]
  assertEqual "text cannot become an executable script" script.validate
    [⟨[], .content (.activeElement "script")⟩]
  let active : Html Message := .element ⟨.html, "iframe"⟩
    [.text ⟨none, "onload"⟩ (some "alert(1)"), .text ⟨none, "srcdoc"⟩ (some "<script>")]
    [.customText "outerText" "replacement"] [] []
  assertEqual "active fields and ownership-changing properties are rejected" active.validate
    [⟨[], .content (.activeField "onload")⟩, ⟨[], .content (.activeField "srcdoc")⟩,
      ⟨[], .content (.ownedField "outerText")⟩]
  let link : Html Message := .element ⟨.svg, "a"⟩
    [.text ⟨some "http://www.w3.org/1999/xlink", "xlink:href"⟩ (some "javascript:alert(1)")]
    [] [] []
  assertEqual "namespaced URLs use the same scheme rules" link.validate
    [⟨[], .content (.unsupportedUrl "xlink:href")⟩]
  let animation : Html Message := .element ⟨.svg, "set"⟩
    [.text ⟨none, "attributeName"⟩ (some "href"), .text ⟨none, "to"⟩ (some "javascript:alert(1)")]
    [] [] []
  assertEqual "animation cannot bypass URL validation" animation.validate
    [⟨[], .content (.activeField "href")⟩]
  let customSvg : Html Message := .element ⟨.custom "http://www.w3.org/2000/svg", "set"⟩
    [.text ⟨none, "attributeName"⟩ (some "href"), .text ⟨none, "to"⟩ (some "javascript:alert(1)")]
    [] [] []
  assertEqual "custom SVG namespace uses the SVG animation checks" customSvg.validate
    [⟨[], .content (.activeField "href")⟩]
  let foreign : Html Message := .foreign { foreignBoundary with properties := [.customText "srcdoc" "<script>"] }
  assertEqual "foreign boundary fields are validated" foreign.validate
    [⟨[], .content (.activeField "srcdoc")⟩]

end Web.Html.Test

def main : IO Unit := Web.Html.Test.run
