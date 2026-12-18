import Render.Page
import Render.Hydration
import Render.ModelTheorems
import Forms.Controls

open Web Web.Render

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)
private def element (name : String) (children : List (Html Unit)) : Html Unit := .element ⟨.html, name⟩ [] [] [] children
private def staticElement (name : String) (children : List (Html Empty)) : Html Empty :=
  .element ⟨.html, name⟩ [] [] [] children
private def success (value : Except Diagnostic String) : IO String :=
  match value with | .ok value => pure value | .error error => throw (IO.userError (reprStr error))
private def rejected (view : Html Unit) (code : String) (context : Context := {}) : IO Unit :=
  match html view {} context with
  | .ok _ => throw (IO.userError s!"Expected {code}")
  | .error error => ensure (error.code == code) s!"Expected {code}, received {error.code}"
private def identity : Identity := ⟨"build-a", 1, 1, 2, "counter", "counter-v1", 3⟩

private def serialization : IO Unit := do
  let resource := "web-resource:0123456789abcdef0123456789abcdef"
  rejected (.element ⟨.html, "img"⟩ [.text ⟨none, "src"⟩ (some resource)] [] [] []) "invalid-html"
  rejected (.element ⟨.html, "a"⟩ [] [.customText "href" resource] [] []) "invalid-html"
  match staticAttributes ⟨.html, "img"⟩ [.text ⟨none, "src"⟩ (some resource)] with
  | .error _ => pure ()
  | .ok _ => throw (IO.userError "Static attributes accepted an unresolved browser resource")
  let value ← success (html (element "p" [.text "<&>\r🦊"]))
  ensure (value == "<p><!--web:text-->&lt;&amp;&gt;&#13;🦊</p>") "Text escaping changed scalar values"
  ensure (escapeAttribute "\"'<>&\r" == "&quot;&#39;&lt;&gt;&amp;&#13;") "Attribute escaping is not context-specific"
  ensure (markerValue "a--🦊" == "97.45.45.129418") "Boundary identities are not comment-safe"
  let textarea ← success (html (element "textarea" [.text "\n<&"]))
  ensure (textarea == "<textarea>\n\n&lt;&amp;</textarea>") "Textarea initial LF or RCDATA escaping changed"
  let pre ← success (html (element "pre" [.text "\nline"]))
  ensure (pre == "<pre><!--web:text-->\nline</pre>") "The pre marker must precede the first LF"
  let staticPre ← success (staticHtml (staticElement "pre" [.fragment [.text "\nline"]]))
  ensure (staticPre == "<pre>\n\nline</pre>") "Static pre initial LF changed"
  let nestedList := element "ul" [element "li" [.text "parent", element "ul" [element "li" [.text "child"]]]]
  let nestedDefinitions := element "dl" [element "dd" [element "dl" [element "dt" [.text "term"], element "dd" [.text "meaning"]]]]
  for view in [nestedList, nestedDefinitions] do
    discard <| success (html view)
    discard <| success (staticHtml view)
  rejected (element "ul" [element "li" [element "li" []]]) "element-context"
  let table ← success (html (element "table" [element "tbody" [element "tr" [element "td" [.text "cell"]]]]))
  ensure (table.contains "<tbody><tr><td>") "Explicit table groups were changed"
  rejected (element "table" [element "tr" []]) "element-context"
  rejected (element "table" [.text "fostered"]) "table-text"
  let svgRoot : Html Unit := .element ⟨.svg, "svg"⟩ [] [] [] []
  let mathRoot : Html Unit := .element ⟨.mathml, "math"⟩ [] [] [] []
  for child in [svgRoot, mathRoot] do
    rejected (element "table" [child]) "element-context"
    for group in ["tbody", "thead", "tfoot", "colgroup"] do
      rejected (element "table" [element group [child]]) "element-context"
    rejected (element "table" [element "tbody" [element "tr" [child]]]) "element-context"
    rejected (element "select" [child]) "element-context"
    for parent in ["optgroup", "option"] do
      rejected (element "select" [element parent [child]]) "element-context"
  discard <| success (html (element "table" [element "tbody" [element "tr" [element "td" [svgRoot]]]]))
  discard <| success (html (element "div" [svgRoot]))
  rejected (element "p" [element "div" []]) "element-context"
  for space in [Html.Namespace.html, .custom "http://www.w3.org/1999/xhtml"] do
    let context : Context := {parent := ⟨.html, "span"⟩, ancestors := [(space, "p")]}
    rejected (element "div" []) "element-context" context
    ensure (!(staticHtml (element "div" []) {} context).isOk) "Static rendering closed an ancestor paragraph"
    discard <| success (html (element "div" []) {} {context with ancestors := [(space, "button"), (.html, "p")]})
    rejected (element "a" []) "element-context" {context with ancestors := [(space, "a")]}
    ensure (!(staticHtml (staticElement "noscript" []) {} {context with ancestors := [(space, "noscript")]}).isOk)
      "Nested noscript was accepted"
  for tag in ["figure", "figcaption", "details", "summary", "dialog", "search", "center", "dir",
      "li", "dd", "dt", "h3", "form", "table", "hr", "p", "ul", "pre"] do
    rejected (element "p" [element tag []]) "element-context"
    rejected (element "p" [element "span" [element tag []]]) "element-context"
    ensure (!(staticHtml (element "p" [element tag []])).isOk) s!"Static paragraph accepted {tag}"
  let ruby := element "p" [element "ruby" [.text "字", element "rt" [.text "じ"]]]
  ensure ((← success (staticHtml ruby)) == "<p><ruby>字<rt>じ</rt></ruby></p>") "Ruby closed its outer paragraph"
  for tag in ["rb", "rp", "rt", "rtc"] do
    discard <| success (html (element "p" [element "ruby" [element tag []]]))
    rejected (element "ruby" [element "p" [element tag [.text "x"]]]) "element-context"
    discard <| success (html (element "ruby" [element "p" [element "span" [element tag []]]]))
    discard <| success (html (element "ruby" [element "object" [element "p" [element tag []]]]))
  let rt := element "rt" [.text "x"]
  discard <| success (html (element "ruby" [element "rtc" [rt]]))
  rejected (element "ruby" [element "rt" [element "li" [rt]]]) "element-context"
  rejected (element "ruby" [element "rtc" [element "rb" [.text "x"]]]) "element-context"
  rejected (element "ruby" [element "rb" [rt]]) "element-context"
  rejected (element "ruby" [element "rt" [element "rt" []]]) "element-context"
  for tag in ["dd", "dt", "li", "optgroup", "option"] do
    let context : Context := {parent := ⟨.html, tag⟩, ancestors := [(.html, "p"), (.html, "ruby")]}
    ensure (!(html (element "rt" []) {} context).isOk) s!"Implied end tags stopped at {tag}"
  discard <| success (html (element "p" [element "select" [element "option" []]]))
  discard <| success (html (element "select" [element "optgroup" [element "option" []]]))
  let itemInSelect : Context := {parent := ⟨.html, "li"⟩, ancestors := [(.html, "select")]}
  discard <| success (html (element "rt" []) {} {itemInSelect with ancestors := [(.html, "select"), (.html, "ruby")]})
  for tag in ["option", "optgroup", "hr", "input", "textarea", "select"] do
    ensure (!(html (element tag []) {} itemInSelect).isOk) s!"List item in a select accepted {tag}"
  for tag in ["option", "optgroup"] do
    ensure (!(html (element tag []) {} {parent := ⟨.html, "p"⟩, ancestors := [(.html, "select")]}).isOk)
      s!"Paragraph in a select accepted {tag}"
    discard <| success (html (element tag []) {} {
      parent := ⟨.html, "span"⟩, ancestors := [(.html, "p"), (.html, "select")] })
  let spanInSelect : Context := {parent := ⟨.html, "span"⟩, ancestors := [(.html, "select")]}
  discard <| success (html (element "hr" []) {} spanInSelect)
  for tag in ["input", "textarea", "select"] do
    ensure (!(html (element tag []) {} spanInSelect).isOk) s!"Span in a select accepted {tag}"
    discard <| success (html (element tag []) {} {spanInSelect with ancestors := [(.html, "object"), (.html, "select")]})
  let foreignFigure := element "p" [.element ⟨.svg, "svg"⟩ [] [] [] [
    .element ⟨.svg, "foreignObject"⟩ [] [] [] [element "figure" []]]]
  ensure ((← success (html foreignFigure)) == "<p><svg><foreignObject><figure></figure></foreignObject></svg></p>")
    "SVG integration crossed paragraph scope"
  discard <| success (html (element "p" [element "button" [element "figure" []]]))
  for tag in ["mi", "mo", "mn", "ms", "mtext", "annotation-xml", "desc"] do
    rejected (element "p" [element tag [element "div" []]]) "element-context"
  let mathDiv := element "p" [.element ⟨.mathml, "math"⟩ [] [] [] [
    .element ⟨.mathml, "mtext"⟩ [] [] [] [element "div" []]]]
  ensure ((← success (html mathDiv)) == "<p><math><mtext><div></div></mtext></math></p>")
    "MathML integration crossed paragraph scope"
  let annotation (encoding : Option String) (child : Html Unit) := element "p" [
    .element ⟨.mathml, "math"⟩ [] [] [] [.element ⟨.mathml, "annotation-xml"⟩
      [.text ⟨none, "encoding"⟩ encoding] [] [] [child]]]
  for encoding in ["TeXt/HtMl", "application/xhtml+xml"] do
    discard <| success (html (annotation (some encoding) (element "div" [])))
  discard <| success (html (annotation none (.element ⟨.svg, "svg"⟩ [] [] [] [])))
  rejected (annotation none (element "div" [])) "element-context"
  for tag in ["a", "button", "form"] do
    rejected (element tag [element "span" [element tag []]]) "element-context"
  discard <| success (html (element "p" [element "span" [element "a" [.text "link"]]]))
  rejected (element "button" [element "button" []]) "element-context"
  rejected (element "nobr" [element "nobr" []]) "element-context"
  rejected (element "dl" [element "dt" [element "dd" []]]) "element-context"
  rejected (element "1invalid" []) "element-context"
  rejected (.element ⟨.mathml, "math"⟩ [] [] [] [.element ⟨.mathml, "div"⟩ [] [] [] []]) "element-context"
  rejected (element "textarea" [element "span" []]) "text-element-children"
  rejected (element "textarea" [.fragment [.text "marker"]]) "text-element-children"
  rejected (element "style" [.text "</StYlE><script>x</script>"]) "raw-text-end"
  rejected (element "input" [.text "lost"]) "void-children"
  let inferredInput ← success (html (.element ⟨.html, "input"⟩ [] [.value "draft"] [] [] : Html Unit))
  ensure (inferredInput == "<input value=\"draft\">") "Live input values must supply HTML defaults"
  let input ← success (html (.element ⟨.html, "input"⟩ [.text ⟨none, "value"⟩ (some "draft")] [.value "draft"] [] [] : Html Unit))
  ensure (input == "<input value=\"draft\">") "A declared native default should serialize"
  let svg : Html Unit := .element ⟨.svg, "svg"⟩ [.text ⟨none, "viewBox"⟩ (some "0 0 1 1")] [] [] [
    .element ⟨.svg, "foreignObject"⟩ [] [] [] [element "p" [.text "HTML"]]]
  let _ ← success (html svg)
  for tag in ["select", "textarea"] do
    let view : Html Unit := .element ⟨.svg, "svg"⟩ [] [] [] [
      .element ⟨.svg, tag⟩ [] [.value "b"] [] []]
    ensure ((← success (html view)) == s!"<svg><{tag} value=\"b\"></{tag}></svg>")
      s!"SVG {tag} must keep its value attribute and empty content"
  let xhtml := Html.Namespace.custom "http://www.w3.org/1999/xhtml"
  let controls : Html Unit := element "div" [
    .element ⟨xhtml, "select"⟩ [] [.value "b"] [] [.element ⟨xhtml, "option"⟩ [] [] [] [.text "b"]],
    .element ⟨xhtml, "textarea"⟩ [] [.value "b"] [] []]
  ensure ((← success (staticHtml controls)) ==
    "<div><select><option selected=\"\">b</option></select><textarea>b</textarea></div>")
    "The XHTML namespace must use HTML control values"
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
  let attributeSelect (value : String) (properties : List Html.Property := []) : Html Unit :=
    .element ⟨.html, "select"⟩ [.text ⟨none, "name"⟩ (some "choice"), .text ⟨none, "value"⟩ (some value)]
      properties [] [option "a" false, option "b" false]
  let attributed ← success (html (element "form" [attributeSelect "b"]))
  ensure (attributed == "<form><select name=\"choice\" value=\"b\"><option value=\"a\"><!--web:text-->a</option>" ++
    "<option value=\"b\" selected=\"\"><!--web:text-->b</option></select></form>")
    "Select value attribute did not select its matching option"
  ensure ((← success (html (attributeSelect "missing"))).contains "data-web-empty-selection")
    "An unmatched select value attribute must leave the selection empty"
  let managed : Html Unit := .control {
    identity := "choice", state := { snapshot := { draft := .options ["a"] } }, handle := fun _ => none }
    (attributeSelect "b")
  for view in [attributeSelect "b" [.value "a"], managed] do
    ensure ((← success (staticHtml view)) == "<select name=\"choice\" value=\"b\">" ++
      "<option value=\"a\" selected=\"\">a</option><option value=\"b\">b</option></select>")
      "The value attribute displaced an explicit selection"
  let select (values : List String) (multiple : Bool) (children : List (Html Unit)) : Html Unit :=
    .control { identity := "choice", state := { snapshot := { draft := .options values } }, handle := fun _ => none }
      (.element ⟨.html, "select"⟩ [.boolean ⟨none, "multiple"⟩ multiple] [] [] children)
  let duplicates := [option "a" false, option "a" true]
  let emptyValue : Html Unit := .element ⟨.html, "select"⟩
    [.text ⟨none, "name"⟩ (some "choice"), .boolean ⟨none, "multiple"⟩ true] [.value ""] [] [
      .element ⟨.html, "option"⟩ [] [.value ""] [] [.text "Label"]]
  ensure ((← success (html (element "form" [emptyValue]))) == "<form><select name=\"choice\" multiple=\"\">" ++
    "<option selected=\"\" value=\"\"><!--web:text-->Label</option></select></form>")
    "An explicit empty option value must override the label"
  for asAttribute in [false, true] do
    let attributes : List Html.Attribute := [.text ⟨none, "name"⟩ (some "choice"), .boolean ⟨none, "multiple"⟩ true] ++
      (if asAttribute then [.text ⟨none, "value"⟩ (some "a")] else [])
    let scalar := Html.element ⟨.html, "select"⟩ attributes (if asAttribute then [] else [.value "a"]) [] duplicates
    ensure ((← success (html (element "form" [scalar]))) == "<form><select name=\"choice\" multiple=\"\"" ++
      (if asAttribute then " value=\"a\"" else "") ++ "><option value=\"a\" selected=\"\"><!--web:text-->a</option>" ++
      "<option value=\"a\"><!--web:text-->a</option></select></form>")
      "A scalar select value must select only the first matching option"
  ensure ((← success (staticHtml (select ["a"] true duplicates))) == "<select multiple=\"\">" ++
    "<option value=\"a\" selected=\"\">a</option><option value=\"a\" selected=\"\">a</option></select>")
    "A managed multiple selection must select every matching option"
  let _ ← success (html (select ["first"] false [option "first" false, option "second" false]))
  let _ ← success (html (select ["second"] false [option "first" true, option "second" true]))
  let _ ← success (html (select ["first", "second"] true [option "first" true, option "second" true]))
  let selected ← success (html (select ["second"] false [option "first" false, option "second" false]))
  ensure (selected.contains "<option value=\"second\" selected=\"\">") "Managed selection did not set the option default"
  let cleared ← success (html (select [] false [option "first" true]))
  ensure (cleared.contains "data-web-empty-selection=\"\"" &&
    cleared.contains "disabled=\"\" hidden=\"\"" &&
    cleared.contains "<option value=\"first\">")
    "Empty single selection must render a blank disabled placeholder, not the first choice"
  let unmatched ← success (html (select ["missing"] false [option "first" true]))
  ensure (unmatched == cleared) "An unmatched single selection must remain blank"
  let emptyMultiple ← success (html (select [] true [option "first" true]))
  ensure (!emptyMultiple.contains "data-web-empty-selection" && !emptyMultiple.contains "selected=")
    "A multiple select must not acquire a placeholder option"
  let inactiveChoice ← success (html (select ["second"] false [
    .conditional "options" false (option "second" true) (option "first" true)]))
  ensure (inactiveChoice.contains "data-web-empty-selection")
    "An inactive conditional option must not prevent an empty selection"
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

private def managedControls : IO Unit := do
  let binding (identity : String) (draft : Forms.Draft) : Html.ControlBinding Unit := {
    identity, state := { snapshot := { draft } }, handle := fun _ => none }
  let form (space : Html.Namespace) : Html Unit :=
    .form { identity := "settings", handle := fun _ => none } <|
      .element ⟨space, "form"⟩ [] [] [] [
        .control (binding "title" (.text "Title")) (.element ⟨space, "input"⟩ [] [] [] []),
        .control (binding "body" (.text "Body")) (.element ⟨space, "textarea"⟩ [] [] [] []),
        .control (binding "choice" (.options ["b"])) (.element ⟨space, "select"⟩ [] [] [] [
          .element ⟨space, "option"⟩ [] [] [] [.text "b"]])]
  let xhtml := form (.custom "http://www.w3.org/1999/xhtml")
  ensure ((form .html).validate.isEmpty && xhtml.validate.isEmpty)
    "HTML and XHTML forms must accept native controls"
  ensure ((← success (html xhtml)) == (← success (html (form .html))))
    "XHTML form and control markup must match HTML"
  let foreignForm := form (.custom "urn:foreign")
  ensure (foreignForm.validate.length == 4 && !(html foreignForm).isOk)
    "A foreign namespace cannot host a native form or its controls"
  let text := Forms.textInput (binding "title" (.text "current <title>"))
  ensure ((← success (staticHtml text)) == "<input value=\"current &lt;title&gt;\">")
    "Text input snapshot was not serialized"
  let textarea := Forms.textArea (binding "body" (.text "\ncurrent <body>"))
  ensure ((← success (staticHtml textarea)) == "<textarea>\n\ncurrent &lt;body&gt;</textarea>")
    "Textarea snapshot or initial LF was changed"
  let checked := Forms.checkbox (binding "accepted" (.checked true))
  ensure ((← success (staticHtml checked)) == "<input type=\"checkbox\" checked=\"\">")
    "Checked snapshot was not serialized"
  let unchecked := Forms.checkbox (binding "accepted" (.checked false)) [.boolean ⟨none, "checked"⟩ true]
  ensure ((← success (staticHtml unchecked)) == "<input type=\"checkbox\">")
    "Explicit reset state replaced the current checked state"
  let choice := Forms.select (binding "choice" (.options ["second"])) [("first", "First"), ("second", "Second")]
  ensure ((← success (staticHtml choice)) ==
    "<select><option value=\"first\">First</option><option value=\"second\" selected=\"\">Second</option></select>")
    "Select snapshot was not serialized"
  let explicit := Forms.textInput (binding "title" (.text "edited"))
    [.text ⟨none, "value"⟩ (some "reset")]
  ensure ((← success (staticHtml explicit)) == "<input value=\"edited\">")
    "Explicit reset state replaced the current text"
  let inferredOption : Html Unit := .control (binding "choice" (.options ["Second item"]))
    (element "select" [element "option" [.text "First"], element "optgroup" [
      element "option" [.text "  Second\n item  "]]])
  ensure ((← success (staticHtml inferredOption)).contains "<option selected=\"\">  Second\n item  </option>")
    "An option without a value attribute did not use normalized text"

  let propertyOption (value label : String) : Html Unit :=
    .element ⟨.html, "option"⟩ [.text ⟨none, "value"⟩ (some "attribute")]
      [.value "earlier", .value value] [] [.text label]
  let propertySelect := .control (binding "choice" (.options ["2"]))
    (element "select" [propertyOption "1" "First", propertyOption "2" "Second"])
  ensure ((← success (staticHtml propertySelect)) ==
    "<select><option value=\"1\">First</option><option selected=\"\" value=\"2\">Second</option></select>")
    "Option properties did not override attributes and earlier properties during selection"
  let fileInput (draft : Forms.Draft) : Html Unit := .control (binding "upload" draft)
    (.element ⟨.html, "input"⟩ [.text ⟨none, "type"⟩ (some "file")] [] [] [])
  ensure ((← success (staticHtml (fileInput (.files [])))) == "<input type=\"file\">")
    "Empty file input failed server rendering"
  let typedInput (attr prop : String) (draft : Forms.Draft) : Html Unit := .control (binding "field" draft)
    (.element ⟨.html, "input"⟩ [.text ⟨none, "type"⟩ (some attr)] [.customText "type" prop] [] [])
  ensure ((← success (staticHtml (typedInput "text" "file" (.files [])))) == "<input type=\"file\">")
    "The file property overrides the text attribute"
  ensure ((← success (staticHtml (typedInput "file" "text" (.text "draft")))).contains "value=\"draft\"")
    "The text property overrides the file attribute"
  ensure ((← success (staticHtml (typedInput "text" "CHECKBOX" (.checked true)))).contains "checked=\"\"")
    "The checkbox property determines the draft kind regardless of case"
  rejected (typedInput "file" "text" (.files [])) "control-draft-kind"
  rejected (typedInput "text" "file" (.text "draft")) "control-draft-kind"
  let selectedFile : Forms.File := {
    name := "photo.png", mediaType := "image/png", size := 32, lastModified := 0 }
  ensure (!(staticHtml (fileInput (.files [selectedFile]))).isOk) "Server file selection was manufactured"
  ensure (!(staticHtml (Forms.textInput (binding "upload" (.files [])))).isOk)
    "File state was applied to a text input"

private def nativeDefaults : IO Unit := do
  let current : Html.ControlBinding Unit := {
    identity := "field", state := { snapshot := { draft := .text "current" } }, handle := fun _ => none }
  let textarea := Forms.textArea current [] [.customText "defaultValue" "reset"]
  ensure ((← success (staticHtml textarea)) == "<textarea>current</textarea>")
    "A reset default displaced the managed textarea value"
  let initial : Html Unit := .element ⟨.html, "textarea"⟩ [] [.customText "defaultValue" "reset"] [] []
  ensure ((← success (staticHtml initial)) == "<textarea>reset</textarea>")
    "A native textarea default was not serialized"
  let input : Html Unit := .element ⟨.html, "input"⟩ []
    [.value "current", .customText "defaultValue" "reset"] [] []
  ensure ((← success (staticHtml input)) == "<input value=\"current\">")
    "A native reset property must precede the live value"
  let checkbox : Html Unit := .element ⟨.html, "input"⟩ [.text ⟨none, "type"⟩ (some "checkbox")]
    [.customBoolean "defaultChecked" true] [] []
  ensure ((← success (staticHtml checkbox)).contains "checked=\"\"") "Default checked state was lost"

private def envelopes : IO Unit := do
  let envelope : Envelope String Nat := ⟨identity, .restore "</script>🦊" 42, [["component", "counter"]], none⟩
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

private def hydrationLimits : IO Unit := do
  let component : Component EffectSig.empty String String Empty Empty (Html Empty) := {
    init := id, activate := fun _ _ => .empty,
    receive := fun _ props _ => .stay props, update := fun _ _ message => Empty.elim message,
    view := fun _ _ => .text "Ready" }
  let settings : Hydration.Settings String String String := {
    identity, propsCodec := Codec.string, snapshotCodec := Codec.string,
    restore := fun _ snapshot => .ok snapshot, limits := { maxStringBytes := 300000 } }
  let payload := String.ofList (List.replicate 270000 'x')
  let item ← IO.ofExcept (settings.body component (.initialize payload))
  let page : Document := { title := "Large snapshot", body := [item] }
  ensure ((← success page.render).contains payload) "Page discarded the hydration string limit"
  let excess := String.ofList (List.replicate 300001 'x')
  ensure (!(settings.body component (.initialize excess)).isOk) "Hydration ignored its string limit"
  let invalid := Document.BodyItem.hydrated identity (.text "Ready") (.string excess) [] settings.limits
  match { page with body := [invalid] }.render with
  | .error error => ensure (error.code == "document-hydration") "Unexpected hydration diagnostic"
  | .ok _ => throw (IO.userError "Page ignored its hydration string limit")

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
    htmlAttributes := [
      .text ⟨none, "dir"⟩ (some "rtl"),
      .text ⟨none, "data-theme"⟩ (some "night")]
    bodyAttributes := [.text ⟨none, "class"⟩ (some "application-shell")]
    entryScript := {
      crossOrigin := some .anonymous
      integrity := some "sha384-entry"
      referrerPolicy := some .strictOriginWhenCrossOrigin
      nonce := some "entry-nonce"
    }
    head := [
      .modulePreload "/assets/shared.mjs",
      .classicScript {
        source := "/assets/legacy.js", deferred := true, integrity := some "sha384-legacy",
        crossOrigin := some .anonymous
      },
      .html (staticElement "style" [.text "body{color:CanvasText}"]),
      .styles]
    body := [
      .html introduction,
      .mount { id := "application", attributes := [.text ⟨none, "class"⟩ (some "workspace")] },
      .moduleScript { source := "/assets/telemetry.mjs", asynchronous := true },
      .entry
    ]
  }
  let mapped : Document := { page with head := page.head ++ [Document.HeadItem.dataScript (.importMap (.object [
    ("imports", .object [("example", .string "/example.mjs")])]))] }
  let nonced ← success (mapped.withScriptNonce "dGVzdC1ub25jZQ==").renderTemplate
  ensure (nonced.contains "type=\"importmap\" nonce=\"dGVzdC1ub25jZQ==\"")
    "The import map did not receive the script nonce"
  ensure ((nonced.splitOn "nonce=\"dGVzdC1ub25jZQ==\"").length == 5)
    "The document nonce did not cover all executable scripts"
  let rendered ← success page.renderTemplate
  ensure (rendered.startsWith "<!doctype html>\n<html lang=\"en-US\" dir=\"rtl\" data-theme=\"night\">")
    "Document root attributes were not rendered"
  ensure (rendered.contains "<body class=\"application-shell\">") "Document body attributes were not rendered"
  ensure (rendered.contains "<title>A &lt;title&gt; &amp; value</title>") "Document titles are not escaped"
  ensure (rendered.contains "content=\"A &quot;quoted&quot; &amp; useful page\"") "Document metadata is not escaped"
  ensure (rendered.contains "<meta name=\"color-scheme\" content=\"dark\">") "Color scheme metadata was not rendered"
  ensure (rendered.contains "<div id=\"application\" class=\"workspace\"></div>") "The mount root was not rendered"
  ensure (rendered.contains "<script src=\"/assets/legacy.js\" crossorigin=\"anonymous\" integrity=\"sha384-legacy\" defer></script>")
    "Classic script options were not rendered"
  ensure (rendered.contains "<style>body{color:CanvasText}</style>") "Static head content was not rendered"
  ensure (rendered.contains (Document.entrySlot ++ "\" crossorigin=\"anonymous\" integrity=\"sha384-entry\" referrerpolicy=\"strict-origin-when-cross-origin\" nonce=\"entry-nonce\""))
    "Application entry options were not rendered"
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
      .link {
        relations := [.alternate, .extension "x\"onload=\"run()", .extension "'<>&"]
        href := "/docs?a=1&b=2"
        media := some "\"<>&"
      },
      .dataScript (.jsonLd (.object [("name", .string "</script> & safe")])),
      .dataScript (.importMap (.object [("imports", .object [("library", .string "/library.mjs")])]))
    ]
  let staticOutput ← success staticDocument.render
  ensure (staticOutput.contains "<base href=\"https://example.test/docs/\">") "Document base was omitted"
  ensure (staticOutput.contains "rel=\"canonical\" href=\"guide\"") "Canonical link was omitted"
  ensure (staticOutput.contains "rel=\"preload\" href=\"/font.woff2\" as=\"font\"") "Preload destination was omitted"
  ensure (staticOutput.contains ("<link rel=\"alternate x&quot;onload=&quot;run() &#39;&lt;&gt;&amp;\"" ++
    " href=\"/docs?a=1&amp;b=2\" media=\"&quot;&lt;&gt;&amp;\">"))
    "Extension relations and adjacent link attributes must stay inside their quotes"
  ensure (staticOutput.contains "<script type=\"importmap\">") "Import map was omitted"
  ensure (staticOutput.contains "\\u003C/script> & safe") "Structured head data was not script-safe"
  ensure (staticOutput.contains "<template><p>Reusable</p></template>" &&
    staticOutput.contains "<noscript><p>Enable JavaScript</p></noscript>")
    "Static document elements were changed"
  ensure (!staticOutput.contains "<!--web:") "Static document content contained hydration markers"
  let xhtml := Html.Namespace.custom "http://www.w3.org/1999/xhtml"
  let withMount := fun space => { staticDocument with
    head := [.html (.element ⟨space, "meta"⟩ [] [] [] [])]
    body := [.mount { id := "app", element := ⟨space, "main"⟩ }] }
  ensure ((← success (withMount xhtml).render) == (← success (withMount .html).render))
    "The XHTML namespace changed the document head or mount"
  let hydrated : Document := {
    title := "Hydrated"
    body := [.hydrated identity (element "p" [.text "Restored"])
      (.object [("value", .string "</script>")])]
  }
  let hydratedOutput ← success hydrated.render
  ensure (hydratedOutput.contains "data-web-root=\"counter\"" &&
    hydratedOutput.contains "<!--web:text-->Restored" &&
    hydratedOutput.contains "data-web-envelope=\"counter\"")
    "Hydrated document content was not rendered"
  ensure (!hydratedOutput.contains "</script></script>" &&
    hydratedOutput.contains "\\u003C/script>") "Hydration data was not script-safe"
  let hydratedTemplate : Web.Render.Document := {
    title := "Hydrated application", head := [.styles],
    body := [.hydrated identity (element "p" [.text "Restored"]) (.object []), .entry] }
  let templateOutput ← success hydratedTemplate.renderTemplate
  ensure (templateOutput.contains Document.stylesSlot && templateOutput.contains Document.entrySlot &&
    templateOutput.contains "data-web-root=\"counter\"") "Hydrated root was not accepted in a template"
  let islands ← success { hydratedTemplate with body := .mount { id := "other" } :: hydratedTemplate.body }.renderTemplate
  ensure (islands.contains "id=\"other\"" && islands.contains "data-web-root=\"counter\"")
    "Independent application roots were omitted"
  let decorated ← success { hydrated with body := [.hydrated identity (element "p" [.text "Restored"])
    (.object []) [.text ⟨none, "class"⟩ (some "island"), .text ⟨none, "data-web-activation"⟩ (some "visible")]] }.render
  ensure (decorated.contains "class=\"island\" data-web-activation=\"visible\"") "Hydrated root attributes were lost"
  match { hydrated with body := [.hydrated identity (element "p" []) (.object [])
    [.text ⟨none, "data-web-root"⟩ (some "wrong")]] }.render with
  | .error error => ensure (error.code == "document-hydration-attributes") "Hydration identity override returned wrong error"
  | .ok _ => throw (IO.userError "Hydration identity was overwritten")
  match { hydratedTemplate with body := .mount {id := identity.root} :: hydratedTemplate.body }.renderTemplate with
  | .error error => ensure (error.code == "document-root-id") "Duplicate root returned wrong error"
  | .ok _ => throw (IO.userError "Duplicate root was accepted")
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
  match { staticDocument with htmlAttributes := [.text ⟨none, "lang"⟩ (some "fr")] }.render with
  | .error error => ensure (error.code == "duplicate-attr") "Duplicate root language used the wrong diagnostic"
  | .ok _ => throw (IO.userError "Duplicate root language was accepted")
  match { staticDocument with bodyAttributes := [.text ⟨none, "onload"⟩ (some "run()") ] }.render with
  | .error error => ensure (error.code == "invalid-html") "Active body attribute used the wrong diagnostic"
  | .ok _ => throw (IO.userError "Active body attribute was accepted")
  match { staticDocument with head := [.html (staticElement "div" [.text "invalid"])] }.render with
  | .error error => ensure (error.code == "document-head-html") "Flow content used the wrong head diagnostic"
  | .ok _ => throw (IO.userError "Flow content was accepted in the document head")
  match { page with entryScript := { nonce := some "" } }.renderTemplate with
  | .error error => ensure (error.code == "document-script") "Empty nonce used the wrong diagnostic"
  | .ok _ => throw (IO.userError "An empty script nonce was accepted")

private def streamingDocuments : IO Unit := do
  let shell := Document.BodyItem.html (staticElement "header" [.text "Shell"])
  let loaded := Document.BodyItem.html (staticElement "main" [.text "Loaded 🦊"])
  let page : Document.Stream (StateM (Array String × Bool)) := {
    title := "Stream"
    body := .sequence [pure (.ok shell), do
      let (chunks, _) ← get
      set (chunks, chunks.any (·.contains "Shell"))
      return .ok loaded] }
  let emit := fun part => modify fun state : Array String × Bool => (state.1.push part, state.2)
  let (result, (chunks, started)) := (page.writeTo emit).run (#[], false)
  ensure (result.isOk && started) "Deferred data loaded before the shell was written"
  let document : Document := { title := "Stream", body := [shell, loaded] }
  let expected ← success document.render
  ensure (String.join chunks.toList == expected) "Streaming changed buffered document output"
  let limit := expected.utf8ByteSize - 1
  let (limited, (parts, _)) := (page.writeTo emit { maxBytes := limit }).run (#[], false)
  ensure (!limited.isOk && (String.join parts.toList).utf8ByteSize ≤ limit)
    "Streaming did not enforce a cumulative UTF-8 byte limit"
  let invalid : Document.Stream (StateM (Array String × Bool)) := { page with title := "" }
  let (invalidResult, (parts, started)) := (invalid.writeTo emit).run (#[], false)
  ensure (!invalidResult.isOk && parts.isEmpty && !started)
    "Invalid document head emitted output or started deferred work"
  let failed : Document.Stream (StateM (Array String × Bool)) := {
    page with body := .sequence [pure (.ok shell), pure (.error ⟨"data-unavailable", [], none⟩)] }
  let (failure, (parts, _)) := (failed.writeTo emit).run (#[], false)
  ensure (!failure.isOk && (String.join parts.toList).contains "Shell" &&
    !(String.join parts.toList).contains "</body>") "Late rendering failure produced a complete document"

private def foreignContent : IO Unit := do
  let view : Html Unit := .foreign {identity := "widget", adapter := "widget", host := ⟨.html, "div"⟩}
    (.typed Codec.string Codec.unit "<&>" (fun _ => none))
  let fallback ← success (html view {foreignHtml := fun _ props => do
    let text ← (Codec.string.decode props).mapError (fun _ => "invalid props")
    return some (.element ⟨.html, "span"⟩ [] [] [] [.text text])})
  ensure (fallback.endsWith "<div><span>&lt;&amp;&gt;</span></div>")
    "Foreign server content did not preserve typed props and text escaping"
  let empty ← success (html view)
  ensure (empty.endsWith "<div></div>") "Default foreign server content must remain empty"
  match html view {foreignHtml := fun _ _ => .error "private loader detail"} with
  | .error error => ensure (error.code == "foreign-server-content") "Foreign resolver failure lost its diagnostic"
  | .ok _ => throw <| IO.userError "Foreign resolver failure was accepted"
  match html view {foreignHtml := fun _ _ => .ok (some (.element ⟨.html, "script"⟩ [] [] [] [.text "alert(1)"]))} with
  | .error _ => pure ()
  | .ok _ => throw <| IO.userError "Foreign server content bypassed HTML validation"

private def contentContainers : IO Unit := do
  let context : Context := {parent := ⟨.html, "table"⟩, ancestors := [(.html, "body"), (.html, "html")]}
  match Document.Content.containerParts ⟨.html, "tbody"⟩ [] [] {} context with
  | .ok (opening, closing, child) => ensure (opening == "<tbody>" && closing == "</tbody>" &&
      child.parent.localName == "tbody") "Stream container lost its table context"
  | .error error => throw <| IO.userError error.code
  for name in ["script", "template", "textarea", "input"] do
    match Document.Content.containerParts ⟨.html, name⟩ [] [] {} {} with
    | .error _ => pure ()
    | .ok _ => throw <| IO.userError ("Unsupported stream container accepted: " ++ name)
  for space in [Html.Namespace.html, .custom "http://www.w3.org/1999/xhtml"] do
    for (attributes, properties) in [([], [Html.Property.value "b"]),
        ([Html.Attribute.text ⟨none, "value"⟩ (some "b")], [])] do
      match Document.Content.containerParts ⟨space, "select"⟩ attributes properties {} {} with
      | .error error => ensure (error.code == "document-stream-container") "Unexpected select diagnostic"
      | .ok _ => throw <| IO.userError "A select container must not synthesize options before its children"
  let page : Document.Stream (StateM (Array String)) := {
    title := "Content"
    body := .deferred "content" (.html (.text "Placeholder"))
      (.pure (.tag "section" [] [.html (.text "Final")])) (fun _ => .html (.text "Failure"))}
  let (result, parts) := (page.writeTo (fun part => modify (·.push part))).run #[]
  ensure (result.isOk && (String.join parts.toList).contains "<section>Final</section>" &&
    !(String.join parts.toList).contains "Placeholder") "Sequential content fallback did not resolve a pure task"

def main : IO Unit := do
  serialization
  managedControls
  nativeDefaults
  envelopes
  startupModes
  hydrationLimits
  documents
  streamingDocuments
  foreignContent
  contentContainers
