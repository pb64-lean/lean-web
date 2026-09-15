import Render.Page
import Render.ModelTheorems

open Web Web.Render

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)
private def element (name : String) (children : List (Html Unit)) : Html Unit := .element ⟨.html, name⟩ [] [] [] children
private def staticElement (name : String) (children : List (Html Empty)) : Html Empty :=
  .element ⟨.html, name⟩ [] [] [] children
private def success (value : Except Diagnostic String) : IO String :=
  match value with | .ok value => pure value | .error error => throw (IO.userError (reprStr error))
private def rejected (view : Html Unit) (code : String) : IO Unit :=
  match html view with
  | .ok _ => throw (IO.userError s!"Expected {code}")
  | .error error => ensure (error.code == code) s!"Expected {code}, received {error.code}"
private def identity : Identity := ⟨"build-a", 1, 1, 2, "counter", "counter-v1", 3⟩

private def serialization : IO Unit := do
  let value ← success (html (element "p" [.text "<&>\r🦊"]))
  ensure (value == "<p><!--web:text-->&lt;&amp;&gt;&#13;🦊</p>") "Text escaping changed scalar values"
  ensure (escapeAttribute "\"<&\r" == "&quot;&lt;&amp;&#13;") "Attribute escaping is not context-specific"
  ensure (markerValue "a--🦊" == "97.45.45.129418") "Boundary identities are not comment-safe"
  let textarea ← success (html (element "textarea" [.text "\n<&"]))
  ensure (textarea == "<textarea>\n\n&lt;&amp;</textarea>") "Textarea initial LF or RCDATA escaping changed"
  let pre ← success (html (element "pre" [.text "\nline"]))
  ensure (pre == "<pre><!--web:text-->\nline</pre>") "The pre marker must precede the first LF"
  let table ← success (html (element "table" [element "tbody" [element "tr" [element "td" [.text "cell"]]]]))
  ensure (table.contains "<tbody><tr><td>") "Explicit table groups were changed"
  rejected (element "table" [element "tr" []]) "element-context"
  rejected (element "table" [.text "fostered"]) "table-text"
  rejected (element "p" [element "div" []]) "element-context"
  rejected (element "button" [element "button" []]) "element-context"
  rejected (element "nobr" [element "nobr" []]) "element-context"
  rejected (element "dl" [element "dt" [element "dd" []]]) "element-context"
  rejected (element "1invalid" []) "element-context"
  rejected (.element ⟨.mathml, "math"⟩ [] [] [] [.element ⟨.mathml, "div"⟩ [] [] [] []]) "element-context"
  rejected (element "textarea" [element "span" []]) "text-element-children"
  rejected (element "textarea" [.fragment [.text "marker"]]) "text-element-children"
  rejected (element "style" [.text "</StYlE><script>x</script>"]) "raw-text-end"
  rejected (element "input" [.text "lost"]) "void-children"
  rejected (.element ⟨.html, "input"⟩ [] [.value "draft"] [] []) "value-default-mismatch"
  let input ← success (html (.element ⟨.html, "input"⟩ [.text ⟨none, "value"⟩ (some "draft")] [.value "draft"] [] [] : Html Unit))
  ensure (input == "<input value=\"draft\">") "A declared native default should serialize"
  let svg : Html Unit := .element ⟨.svg, "svg"⟩ [.text ⟨none, "viewBox"⟩ (some "0 0 1 1")] [] [] [
    .element ⟨.svg, "foreignObject"⟩ [] [] [] [element "p" [.text "HTML"]]]
  let _ ← success (html svg)
  rejected (.element ⟨.svg, "svg"⟩ [.text ⟨none, "viewbox"⟩ (some "0 0 1 1")] [] [] []) "attr-case"
  let source : Html.SourceLocation := ⟨"Example.lean", 8, 3⟩
  let raw : Html.Raw.Boundary := { identity := "article", source := .deliberatelyTrusted "</script><strong>raw</strong>" }
  rejected (.raw raw) "raw-html-server"
  let placeholder ← success (html (.raw { raw with server := .placeholder } : Html Unit))
  ensure (placeholder == "<!--web:raw:97.114.116.105.99.108.101--><div></div>") "Raw placeholders must exclude their markup"
  rejected (.raw { raw with host := ⟨.html, "textarea"⟩, server := .placeholder }) "raw-html-boundary"
  rejected (element "table" [.raw { raw with server := .placeholder }]) "element-context"
  ensure (paths (Html.raw (Msg := Unit) raw) == [["raw", "article"]]) "Raw descendants must not introduce hydration paths"
  match html (.located source (element "p" [element "div" []])) with
  | .error error => ensure (error.source == some source) "Unrepresentable content lost its source location"
  | .ok _ => throw (IO.userError "Invalid nesting was accepted")
  let option (value : String) (selected : Bool) : Html Unit :=
    .element ⟨.html, "option"⟩ [.text ⟨none, "value"⟩ (some value), .boolean ⟨none, "selected"⟩ selected] [] [] [.text value]
  let select (values : List String) (multiple : Bool) (children : List (Html Unit)) : Html Unit :=
    .control { identity := "choice", state := { snapshot := { draft := .options values } }, handle := fun _ => none }
      (.element ⟨.html, "select"⟩ [.boolean ⟨none, "multiple"⟩ multiple] [] [] children)
  let _ ← success (html (select ["first"] false [option "first" false, option "second" false]))
  let _ ← success (html (select ["second"] false [option "first" true, option "second" true]))
  let _ ← success (html (select ["first", "second"] true [option "first" true, option "second" true]))
  rejected (select ["second"] false [option "first" false, option "second" false]) "value-default-mismatch"
  rejected (select [] false [option "first" false]) "value-default-mismatch"
  let _ ← success (html (.element ⟨.html, "input"⟩ [.text ⟨none, "checked"⟩ (some "checked")] [.checked true] [] [] : Html Unit))
  ensure (!(html (element "div" []) {} { parent := ⟨.html, "p"⟩ }).isOk) "Insertion context must include its parent"
  rejected (element "template" [element "p" [.text "fallback"]]) "static-only-element"
  rejected (element "noscript" [.text "Enable scripts"] : Html Unit) "static-only-element"
  let staticTemplate ← success (staticHtml
    (staticElement "template" [staticElement "p" [.text "fallback"]]))
  ensure (staticTemplate == "<template><p>fallback</p></template>")
    "Static template content included hydration markers"
  let staticFallback ← success (staticHtml
    (staticElement "noscript" [staticElement "p" [.text "Enable scripts"]]))
  ensure (staticFallback == "<noscript><p>Enable scripts</p></noscript>")
    "Static noscript content was not serialized"
  ensure (!(staticHtml (staticElement "noscript" [staticElement "noscript" []])).isOk)
    "Nested noscript content was accepted"

private def envelopes : IO Unit := do
  let envelope : Envelope String Nat := ⟨identity, .restore "</script>🦊" 42, [["component", "counter"]]⟩
  let .ok text := envelope.encode Codec.string Codec.natString | throw (IO.userError "Envelope encoding failed")
  ensure (!text.contains "</script>" && text.contains "\\u003C/script>") "Envelope serialization is not script-safe"
  let .ok decoded := Envelope.decode identity Codec.string Codec.natString text | throw (IO.userError "Envelope decoding failed")
  ensure (decoded.identity == identity && decoded.paths == envelope.paths) "Envelope identity or paths changed"
  match decoded.payload with
  | .restore input snapshot => ensure (input == "</script>🦊" && snapshot == 42) "Restoration data changed"
  | _ => throw (IO.userError "Restoration mode changed")
  for changed in [{ identity with build := "build-b" }, { identity with root := "other" },
      { identity with runtimeAbi := 2 }, { identity with protocol := 2 }, { identity with schema := 3 },
      { identity with viewFormat := 4 }, { identity with template := "other" }] do
    ensure (!(Envelope.decode changed Codec.string Codec.natString text).isOk) "Stale identity was accepted"
  let bad := text.replace "\"mode\":\"restore\"" "\"mode\":\"initialize\""
  ensure (!(Envelope.decode identity Codec.string Codec.natString bad).isOk) "Initialization accepted a snapshot"
  let .ok script := inlineEnvelope Codec.string Codec.natString envelope | throw (IO.userError "Inline envelope failed")
  ensure (script.endsWith "</script>" && !(script.dropEnd 9).toString.contains "</script>") "Inline data terminated its script element"

private def startupModes : IO Unit := do
  let component : Component EffectSig.empty Nat Nat Empty Empty (Html Empty) := {
    init := (· + 1), activate := fun _ _ => .empty,
    receive := fun _ props _ => .stay props, update := fun _ _ message => Empty.elim message,
    view := fun _ state => .text (toString state) }
  let restore := fun (_ : Nat) (snapshot : Nat) => (Except.ok snapshot : Except String Nat)
  ensure (((startup component restore (.initialize 10)).toOption.map (·.state)) == some 11) "Initialization did not use supplied data"
  ensure (((startup component restore (.restore 10 7)).toOption.map (·.state)) == some 7) "Restoration also ran initialization"
  let .ok rendered := initialHtml component 10 | throw (IO.userError "Server rendering failed")
  ensure (rendered == "<!--web:text-->11") "Server rendering changed the initial view"

private def documents : IO Unit := do
  let base := Document.application "A <title> & value" "application" [
    .colorScheme .dark,
    .themeColor "#123456",
    .named "description" "A \"quoted\" & useful page"
  ]
  let introduction : Html Empty := .element ⟨.html, "header"⟩ [] [] [] [.text "Static introduction"]
  let page : Document := {
    base with
    language := "en-US"
    head := [.modulePreload "/assets/shared.mjs", .styles]
    body := [
      .html introduction,
      .mount { id := "application", attributes := [.text ⟨none, "class"⟩ (some "workspace")] },
      .moduleScript ⟨"/assets/telemetry.mjs", true⟩,
      .entry
    ]
  }
  let rendered ← success page.renderTemplate
  ensure (rendered.startsWith "<!doctype html>\n<html lang=\"en-US\">") "Document language was not rendered"
  ensure (rendered.contains "<title>A &lt;title&gt; &amp; value</title>") "Document titles are not escaped"
  ensure (rendered.contains "content=\"A &quot;quoted&quot; &amp; useful page\"") "Document metadata is not escaped"
  ensure (rendered.contains "<meta name=\"color-scheme\" content=\"dark\">") "Color scheme metadata was not rendered"
  ensure (rendered.contains "<div id=\"application\" class=\"workspace\"></div>") "The mount root was not rendered"
  ensure (rendered.contains Document.stylesSlot && rendered.contains Document.entrySlot) "Bundle slots were not rendered"
  match { page with title := Document.entrySlot }.renderTemplate with
  | .error error => ensure (error.code == "document-reserved-slot") "Reserved title content returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "A reserved bundle slot was accepted in a title")
  match { page with metadata := [.named "description" Document.stylesSlot] }.renderTemplate with
  | .error error => ensure (error.code == "document-reserved-slot") "Reserved metadata content returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "A reserved bundle slot was accepted in metadata")
  let reservedText : Html Empty := .element ⟨.html, "p"⟩ [] [] [] [.text Document.entrySlot]
  match { page with body := [.html reservedText, .mount { id := "application" }, .entry] }.renderTemplate with
  | .error error => ensure (error.code == "document-reserved-slot") "Reserved body text returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "A reserved bundle slot was accepted in body text")
  let staticDocument := Document.staticPage "Reference" [
      staticElement "main" [
        staticElement "template" [staticElement "p" [.text "Reusable"]],
        staticElement "noscript" [staticElement "p" [.text "Enable JavaScript"]]
      ]
    ] [.named "description" "Static & typed"] [
      .base ⟨"https://example.test/docs/", none⟩,
      .link (.canonical "guide"),
      .link (.icon "/icon.svg" (some "image/svg+xml") ["any"]),
      .link (.preload "/font.woff2" .font),
      .dataScript (.jsonLd (.object [("name", .string "</script> & safe")])),
      .dataScript (.importMap (.object [("imports", .object [("library", .string "/library.mjs")])]))
    ]
  let staticOutput ← success staticDocument.render
  ensure (staticOutput.contains "<base href=\"https://example.test/docs/\">") "Document base was omitted"
  ensure (staticOutput.contains "rel=\"canonical\" href=\"guide\"") "Canonical link was omitted"
  ensure (staticOutput.contains "rel=\"preload\" href=\"/font.woff2\" as=\"font\"") "Preload destination was omitted"
  ensure (staticOutput.contains "<script type=\"importmap\">") "Import map was omitted"
  ensure (staticOutput.contains "\\u003C/script> & safe") "Structured head data was not script-safe"
  ensure (staticOutput.contains "<template><p>Reusable</p></template>" &&
    staticOutput.contains "<noscript><p>Enable JavaScript</p></noscript>")
    "Static document elements were changed"
  ensure (!staticOutput.contains "<!--web:") "Static document content contained hydration markers"
  match (Document.application "App" "app").render with
  | .error error => ensure (error.code == "document-unresolved-slot") "Unresolved slots returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "A template was rendered as a complete document")
  match { staticDocument with metadata := [.httpEquiv " refresh " "0; url=/other"] }.render with
  | .error error => ensure (error.code == "document-metadata") "Refresh metadata returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "Refresh metadata was accepted")
  match { staticDocument with head := [.link (.canonical "javascript:alert(1)")] }.render with
  | .error error => ensure (error.code == "document-link") "Executable link returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "An executable link was accepted")
  match { staticDocument with head := [.dataScript (.importMap (.array []))] }.render with
  | .error error => ensure (error.code == "document-data-script") "Invalid import map returned the wrong diagnostic"
  | .ok _ => throw (IO.userError "A non-object import map was accepted")

def main : IO Unit := do
  serialization
  envelopes
  startupModes
  documents
