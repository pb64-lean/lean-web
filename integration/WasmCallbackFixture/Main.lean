import Syntax.Html
import Wasm.Application

namespace Web.Integration.WasmCallbackFixture

open scoped Web.Syntax

structure Model where
  limit : Nat := 36
  version : Nat := 0
  messages : List String := []

inductive Msg where
  | narrow
  | advance
  | completed (value : String)

private def request (operation : Html.Immediate.Operation) (label : String) : Html.Immediate.Request Msg := {
  operation
  success := fun _ => some (.completed label)
  failure := fun kind _ => some (.completed (label ++ ":" ++ kind))
}

private def triangular (limit value : Nat) : Bool :=
  value ≤ limit && (List.range (limit + 1)).any (fun index => index * (index + 1) / 2 == value)

private def beforeInput (limit : Nat) : Html.EventBinding Msg := {
  eventType := .beforeInput
  handle := fun _ => none
  immediate := .callback fun input =>
    if input.composing then none
    else match input.data with
      | none => none
      | some inserted =>
        let accepted := ((input.value ++ inserted).toNat?).any (triangular limit)
        if accepted then none else some (request .preventDefault ("rejected:" ++ toString limit))
}

private def stateLabel (state : Model) : String := "version-" ++ toString state.version

private def drag (state : Model) : Html.EventBinding Msg := {
  eventType := .dragStart
  handle := fun _ => some .advance
  immediate := .callback fun input =>
    let value := stateLabel state ++ ":" ++ (if input.modifiers.shiftKey then "SHIFT" else "plain")
    some (request (.sequence [.setTransferData .drag "text/plain" value, .setDragEffect .copy])
      ("drag:" ++ stateLabel state))
}

private def copy (state : Model) : Html.EventBinding Msg := {
  eventType := .copy
  handle := fun _ => some .advance
  immediate := .callback fun input =>
    let source := (input.clipboard.bind (·.get? "text/plain")).getD ""
    let value := stateLabel state ++ ":" ++ String.ofList source.toList.reverse
    some (request (.sequence [.preventDefault, .setTransferData .clipboard "text/plain" value])
      ("copy:" ++ stateLabel state))
}

private def asynchronousClipboard (state : Model) : Html.EventBinding Msg := {
  eventType := .click
  handle := fun _ => some .advance
  immediate := .callback fun _ => some (request (.writeClipboard (stateLabel state))
    ("clipboard:" ++ stateLabel state))
}

def component : Component EffectSig.empty Unit Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := .stay <| match message with
    | .narrow => { state with limit := 6 }
    | .advance => { state with version := state.version + 1 }
    | .completed value => { state with messages := state.messages ++ [value] }
  view _ state := html! main {
    h1 { "Synchronous Lean selectors" },
    output [id := "limit"] { {toString state.limit} },
    output [id := "version"] { {toString state.version} },
    output [id := "messages"] { {String.intercalate "|" state.messages} },
    input [id := "numbers", event (beforeInput state.limit)],
    button [id := "narrow", type := "button", on click := fun _ => some Msg.narrow] { "Lower limit" },
    div [id := "drag", attr "draggable" := "true", event (drag state)] { "Drag" },
    input [id := "copy", event (copy state)],
    button [id := "async", type := "button", event (asynchronousClipboard state)] { "Copy asynchronously" }
  }

def settings : Wasm.Application.Settings EffectSig.empty Unit Model Msg Empty where
  component := component
  interpreter := .empty
  application := {host := "#app", props := fun _ => (), presentation := fun _ => {title := "Synchronous Lean selectors"}}

end Web.Integration.WasmCallbackFixture
