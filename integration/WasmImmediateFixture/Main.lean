import Syntax.Html
import Wasm.Application

open scoped Web.Syntax

namespace Web.Integration.WasmImmediateFixture

structure Model where
  messages : List String := []

inductive Msg where
  | append (value : String)

private def result (label : String) (outcome : Except (Html.Immediate.Failure Empty) Unit) : Option Msg :=
  some (.append <| label ++ ":" ++ match outcome with
    | .ok _ => "ok"
    | .error (.browser .unsupported) => "unsupported"
    | .error (.browser .denied) => "denied"
    | .error (.browser .targetMissing) => "targetMissing"
    | .error (.browser .invalidArgument) => "invalidArgument"
    | .error (.browser (.failed _)) => "failed"
    | .error (.invalidResult _) => "invalidResult"
    | .error (.application value) => nomatch value)

private def rule (label : String) (action : Html.Immediate.ActionTemplate Unit Empty)
    (predicate : Html.Immediate.Predicate := {}) : Html.Immediate.Rule Msg :=
  .make action (result label) predicate

private def immediateBinding (label : String) (action : Html.Immediate.ActionTemplate Unit Empty)
    (predicate : Html.Immediate.Predicate := {}) : Html.EventBinding Msg := {
  eventType := .click
  policy := { preventDefault := true }
  handle := fun _ => some (.append ("trigger:" ++ label))
  immediate := .rules [rule label action predicate]
}

private def text (value : String) : Html.Immediate.Text := .literal value
private def field (eventField : Html.Immediate.EventField) : Html.Immediate.Text := .field eventField

private def htmlAttribute (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

private def actionElement (tag identity label : String) (binding : Html.EventBinding Msg)
    (attributes : List Html.Attribute := []) : Html Msg :=
  .element ⟨.html, tag⟩ (htmlAttribute "id" identity :: attributes) [] [binding] [.text label]

private def inputBinding : Html.EventBinding Msg := {
  eventType := .beforeInput
  handle := fun _ => none
  immediate := .rules [rule "rejected" .preventDefault {
    all := [.equals .composing "false", .notMatching .data (.star .digit)] }]
}

private def dragBinding : Html.EventBinding Msg := {
  eventType := .dragStart
  handle := fun _ => none
  immediate := .rules [rule "drag" (.sequence [
    .setTransferData .drag "text/plain" "resource/42", .setDragEffect .copy])]
}

private def dropBinding : Html.EventBinding Msg := {
  eventType := .drop
  policy := { preventDefault := true }
  handle := fun payload => some (.append ("dropped:" ++
    ((payload.dataTransfer.bind (·.get? "text/plain")).getD "missing")))
}

private def copyBinding : Html.EventBinding Msg := {
  eventType := .copy
  handle := fun _ => none
  immediate := .rules [rule "copy-event" (.sequence [
    .preventDefault, .setTransferData .clipboard "text/plain" "custom clipboard"])]
}

private def view (model : Model) : Html Msg :=
  html! main [id := "immediate-fixture"] {
    h1 { "Wasm immediate actions" },
    output [id := "messages"] { {Html.text (String.intercalate "|" model.messages)} },
    input [id := "focus-0", on focus := fun _ => some (.append "focused")] {},
    input [id := "checkbox", type := "checkbox", attr "aria-label" := "Checkbox",
      on change := fun input => some (.append ("checked:" ++ toString input.checked))] {},
    {actionElement "a" "focus" "Focus"
      (immediateBinding "focus" (.focusId (text "focus-" ++ field .button))) [htmlAttribute "href" "#unexpected"]},
    {actionElement "button" "popup" "Open" (immediateBinding "popup" (.openWindow
      (text "/?popup=" ++ field .trusted ++ text "&button=" ++ field .button)) .trusted) [htmlAttribute "type" "button"]},
    {actionElement "button" "invalid-popup" "Invalid popup"
      (immediateBinding "invalid" (.openWindow "javascript:alert(1)")) [htmlAttribute "type" "button"]},
    {actionElement "button" "clipboard" "Copy" (immediateBinding "clipboard" (.writeClipboard
      (text "copied:" ++ field .trusted ++ text ":" ++ field .button)) .trusted) [htmlAttribute "type" "button"]},
    {.element ⟨.html, "input"⟩ [htmlAttribute "id" "digits", htmlAttribute "aria-label" "Digits only"] [] [inputBinding] []},
    {actionElement "div" "drag-source" "Drag resource" dragBinding [htmlAttribute "draggable" "true"]},
    {.element ⟨.html, "div"⟩ [htmlAttribute "id" "drop-target"] [] [
      { eventType := .dragOver, policy := { preventDefault := true }, handle := fun _ => none,
        immediate := .rules [rule "drag-over" (.setDropEffect .copy)] }, dropBinding] [.text "Drop resource here"]},
    {.element ⟨.html, "input"⟩ [htmlAttribute "id" "copy-event"] [.value "Select and copy"] [copyBinding] []},
    {.element ⟨.html, "button"⟩ [htmlAttribute "id" "capture", htmlAttribute "type" "button"] [] [
      { eventType := .pointerDown, handle := fun _ => none,
        immediate := .rules [rule "capture" (.pointerCapture true)] },
      { eventType := .gotPointerCapture, handle := fun _ => some (.append "pointer-captured") }]
      [.text "Capture pointer"]}
  }

private def update (_ : Unit) (model : Model) (message : Msg) :
    Step EffectSig.empty Model Msg Empty :=
  match message with
  | .append value => .stay { model with messages := model.messages ++ [value] }

def component : Component EffectSig.empty Unit Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ model := .stay model
  update := update
  view _ := view

def application : Browser.Application.Description Unit (ComponentState Unit Model) Msg Empty where
  host := "#immediate-root"
  props _ := ()
  presentation _ := { title := "Wasm immediate actions" }

def settings : Wasm.Application.Settings EffectSig.empty Unit Model Msg Empty where
  component := component
  interpreter := .empty
  application := application

end Web.Integration.WasmImmediateFixture
