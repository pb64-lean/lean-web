import Browser.Browser
import Codec.Model

namespace Web.Wasm

open Web.Codec

private def field (name : String) (value : Value) : String × Value := (name, value)

private def namespaceUri : Html.Namespace → String
  | .html => "http://www.w3.org/1999/xhtml"
  | .svg => "http://www.w3.org/2000/svg"
  | .mathml => "http://www.w3.org/1998/Math/MathML"
  | .custom uri => uri

private def encodeAttribute : Html.Attribute → Value
  | .text name value =>
      .object [field "name" (.string name.localName),
        field "namespace" (name.namespaceUri.map Value.string |>.getD .null),
        field "value" (value.map Value.string |>.getD .null)]
  | .boolean name present =>
      .object [field "name" (.string name.localName),
        field "namespace" (name.namespaceUri.map Value.string |>.getD .null),
        field "value" (if present then .string "" else .null)]

private def property : Html.Property → String × Value
  | .value value => field "value" (.string value)
  | .checked value => field "checked" (.bool value)
  | .selected value => field "selected" (.bool value)
  | .disabled value => field "disabled" (.bool value)
  | .readOnly value => field "readOnly" (.bool value)
  | .tabIndex value => field "tabIndex" (.number (toString value))
  | .customText name value => field name (.string value)
  | .customBoolean name value => field name (.bool value)
  | .customInteger name value => field name (.number (toString value))

private def eventName : Html.EventType → String
  | .click => "click"
  | .submit => "submit"
  | .input => "input"
  | .beforeInput => "beforeinput"
  | .change => "change"
  | .keyDown => "keydown"
  | .keyUp => "keyup"
  | .focus => "focus"
  | .blur => "blur"
  | .compositionStart => "compositionstart"
  | .compositionUpdate => "compositionupdate"
  | .compositionEnd => "compositionend"
  | .custom name => name

private def propagation : Html.Propagation → String
  | .normal => "normal"
  | .stop => "stop"
  | .stopImmediate => "stopImmediate"

def bindingEventAddress (path : String) (index : Nat) : String :=
  path ++ ":event:" ++ toString index

def bindingControlAddress (path : String) : String := path ++ ":control"
def bindingFormAddress (path : String) : String := path ++ ":form"
def bindingChildPath (path : String) (index : Nat) : String := path ++ "/" ++ toString index

private def event (path : String) (index : Nat) (binding : Html.EventBinding Msg) : Value :=
  .object [field "binding" (.string (bindingEventAddress path index)),
    field "type" (.string (eventName binding.eventType)),
    field "capture" (.bool (binding.policy.phase == .capture)),
    field "passive" (.bool binding.policy.passive),
    field "preventDefault" (.bool binding.policy.preventDefault),
    field "propagation" (.string (propagation binding.policy.propagation))]

private def selection (value : Option Forms.Selection) : Value :=
  match value with
  | none => .null
  | some value => .object [
      field "start" (.number (toString value.start.value)),
      field "stop" (.number (toString value.stop.value)),
      field "direction" (.string <| match value.direction with
        | .forward => "forward"
        | .backward => "backward"
        | .none => "none")]

private def snapshot (value : Forms.Snapshot) : Value :=
  let (kind, text, checked, options) := match value.draft with
    | .text text => ("text", text, false, [])
    | .checked checked => ("checked", "", checked, [])
    | .options options => ("options", "", false, options)
  .object [field "kind" (.string kind), field "value" (.string text),
    field "checked" (.bool checked), field "selectedValues" (.array (options.map Value.string)),
    field "selection" (selection value.selection),
    field "composition" (.string <| match value.composition with
      | .inactive => "inactive"
      | .active => "active"
      | .uncertain => "uncertain"),
    field "capabilities" (.object [
      field "draft" (.string <| match value.capabilities.draft with
        | .text => "text"
        | .native => "native"
        | .checked => "checked"
        | .options => "options"
        | .files => "files"),
      field "selection" (.string (if value.capabilities.selection then "utf16" else "none"))])]

private def appendField (value : Value) (entry : String × Value) : Except String Value :=
  match value with
  | .object fields => .ok (.object (fields ++ [entry]))
  | _ => .error "A semantic control or form must wrap an element"

private partial def encodeView (path : String) : Html Msg → Except String Value
  | .text value => .ok (.object [field "kind" (.string "text"), field "value" (.string value)])
  | .element name attributes properties events children => do
      let children ← children.mapIdxM fun index child => encodeView (bindingChildPath path index) child
      return .object [field "kind" (.string "element"), field "tag" (.string name.localName),
        field "namespace" (.string (namespaceUri name.space)),
        field "attributes" (.array (attributes.map encodeAttribute)),
        field "properties" (.object (properties.map property)),
        field "events" (.array (events.mapIdx (event path))), field "children" (.array children)]
  | .fragment children => do
      let children ← children.mapIdxM fun index child => encodeView (bindingChildPath path index) child
      return .object [field "kind" (.string "fragment"), field "children" (.array children)]
  | .conditional identity condition whenTrue whenFalse => do
      let content ← encodeView (bindingChildPath path 0) (if condition then whenTrue else whenFalse)
      let empty := Value.object [field "kind" (.string "fragment"), field "children" (.array [])]
      return .object [field "kind" (.string "conditional"), field "identity" (.string identity),
        field "condition" (.bool condition), field "whenTrue" (if condition then content else empty),
        field "whenFalse" (if condition then empty else content)]
  | .keyed identity children => do
      let children ← children.mapIdxM fun index child => do
        let view ← encodeView (bindingChildPath path index) child.2
        return .object [field "key" (.string child.1), field "view" view]
      return .object [field "kind" (.string "keyed"), field "identity" (.string identity),
        field "children" (.array children)]
  | .component boundary content => do
      let content ← encodeView (bindingChildPath path 0) content
      return .object [field "kind" (.string "component"), field "slot" (.string boundary.slot),
        field "componentType" (.string boundary.componentType), field "key" (.string boundary.key),
        field "view" content]
  | .foreign boundary =>
      .ok (.object [field "kind" (.string "foreign"), field "identity" (.string boundary.identity),
        field "adapter" (.string boundary.adapter), field "tag" (.string boundary.host.localName),
        field "namespace" (.string (namespaceUri boundary.host.space)),
        field "attributes" (.array (boundary.attributes.map encodeAttribute)),
        field "properties" (.object (boundary.properties.map property))])
  | .raw boundary =>
      let (mode, input, sanitizer) := match boundary.source with
        | .deliberatelyTrusted markup => ("trusted", markup, "")
        | .sanitize name input => ("sanitize", input, name)
      .ok (.object [field "kind" (.string "raw"), field "identity" (.string boundary.identity),
        field "tag" (.string boundary.host.localName), field "namespace" (.string (namespaceUri boundary.host.space)),
        field "attributes" (.array (boundary.attributes.map encodeAttribute)),
        field "server" (.string (if boundary.server == .placeholder then "placeholder" else "reject")),
        field "raw" (.object [field "mode" (.string mode), field "value" (.string input),
          field "sanitizer" (.string sanitizer)])])
  | .located source content => do
      let content ← encodeView (bindingChildPath path 0) content
      return .object [field "kind" (.string "located"),
        field "source" (.object [field "file" (.string source.file),
          field "line" (.number (toString source.line)), field "column" (.number (toString source.column))]),
        field "view" content]
  | .control binding content => do
      let content ← encodeView (bindingChildPath path 0) content
      appendField content <| field "control" (.object [field "binding" (.string (bindingControlAddress path)),
        field "identity" (.string binding.identity), field "snapshot" (snapshot binding.state.snapshot),
        field "serial" (.string (toString binding.state.lastObservation)),
        field "revision" (.string (toString binding.state.editRevision)),
        field "externalRevision" (.string (toString binding.state.externalRevision)),
        field "composition" (.string (if binding.policy.composition == .replace then "replace" else "defer")),
        field "reconciliation" (.string (if binding.policy.reconciliation == .external then "external" else "user"))])
  | .form binding content => do
      let content ← encodeView (bindingChildPath path 0) content
      appendField content <| field "form" (.object [field "binding" (.string (bindingFormAddress path)),
        field "identity" (.string binding.identity),
        field "mode" (.string (if binding.mode == .intercept then "intercept" else "native"))])
def encodeViewText (view : Html Msg) : Except String String := do
  match view.validate with
  | issue :: _ => throw s!"Invalid semantic view: {repr issue}"
  | [] => pure ()
  let value ← encodeView "root" view
  let limits : Codec.Limits := {
    maxDepth := 128
    maxCollection := 262144
    maxNodes := 1048576
    maxStringBytes := 1048576
    maxBytes := 67108864
  }
  (Codec.serialize value limits).mapError reprStr

end Web.Wasm
