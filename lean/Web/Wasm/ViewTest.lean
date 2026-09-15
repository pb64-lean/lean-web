import Wasm.Input
import Forms.Controls

namespace Web.Wasm.Test

inductive Msg where
  | pressed
  | edited (value : String)
  | immediate (value : String)
  | foreign (value : String)
  deriving BEq, Repr

private def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

private def view : Html Msg := .fragment [
  .element ⟨.html, "button"⟩ [attr "type" "button"] [] [{
    eventType := .click
    policy := { preventDefault := true }
    handle := fun _ => some .pressed
  }] [.text "Save"],
  Forms.textInput {
    identity := "title"
    state := { snapshot := { draft := .text "Before" } }
    handle := fun input =>
      let state := Forms.reduce {} { snapshot := { draft := .text "Before" } } input
      match state.snapshot.draft with
      | .text value => some (.edited value)
      | _ => none
  } [attr "id" "title"]
]

private def eventInput :=
  "{\"kind\":\"event\",\"binding\":\"root/0:event:0\",\"payload\":{" ++
  "\"facts\":{\"trusted\":true,\"cancelable\":true,\"bubbles\":true}," ++
  "\"modifiers\":{\"altKey\":false,\"controlKey\":false,\"metaKey\":false,\"shiftKey\":false}," ++
  "\"button\":\"0\",\"key\":\"\",\"code\":\"\",\"repeating\":false,\"composing\":false," ++
  "\"value\":\"\",\"inputType\":\"\",\"data\":null,\"compositionData\":\"\",\"selection\":null}}"

private def controlInput :=
  "{\"kind\":\"control\",\"binding\":\"root/1:control\",\"payload\":{" ++
  "\"serial\":\"1\",\"kind\":\"edit\",\"snapshot\":{\"kind\":\"text\",\"value\":\"After\"," ++
  "\"checked\":false,\"selectedValues\":[],\"selection\":null,\"composition\":\"inactive\"," ++
  "\"capabilities\":{\"draft\":\"text\",\"selection\":\"utf16\"}}," ++
  "\"inputType\":\"insertText\",\"data\":\"r\"}}"

private def immediateRule : Html.Immediate.Rule Msg :=
  .make (.writeClipboard
    (Html.Immediate.Text.literal "clip:" ++ Html.Immediate.Text.field .trusted))
    (fun result => some (.immediate <| match result with
      | .ok _ => "ok"
      | .error (.browser .denied) => "denied"
      | .error _ => "other")) .trusted

private def immediateView : Html Msg :=
  .element ⟨.html, "button"⟩ [] [] [{
    eventType := .click
    handle := fun _ => none
    immediate := .rules [
      { predicate := ⟨[.equals .trusted "false"]⟩
        operation := .openWindow "/untrusted"
        success := fun _ => none
        failure := fun _ _ => none },
      immediateRule
    ]
  }] [.text "Copy"]

private def immediateInput (outcome : String) :=
  "{\"kind\":\"immediate\",\"binding\":\"root:event:0\",\"payload\":{" ++
  "\"rule\":\"1\",\"event\":{" ++
  "\"facts\":{\"trusted\":true,\"cancelable\":true,\"bubbles\":true}," ++
  "\"modifiers\":{\"altKey\":false,\"controlKey\":false,\"metaKey\":false,\"shiftKey\":false}," ++
  "\"button\":\"0\",\"key\":\"\",\"code\":\"\",\"repeating\":false,\"composing\":false," ++
  "\"value\":\"\",\"inputType\":\"\",\"data\":null,\"compositionData\":\"\",\"selection\":null}," ++
  "\"outcome\":" ++ outcome ++ "}}"

private def foreignView : Html Msg :=
  .foreign {
    identity := "picker"
    adapter := "picker"
    host := ⟨.html, "section"⟩
  } (.typed Codec.string Codec.string "alpha" fun value => some (.foreign value))

private def foreignInput (value : String) :=
  "{\"kind\":\"foreign\",\"binding\":\"root:foreign\",\"payload\":\"" ++ value ++ "\"}"

inductive ButtonState where
  | ready
  | saved
  deriving DecidableEq

inductive ButtonMsg where
  | activate (state : ButtonState)
  deriving DecidableEq

private def buttonLabel : ButtonState → String
  | .ready => "Save"
  | .saved => "Saved"

private def buttonBinding (state : ButtonState) : Html.EventBinding ButtonMsg := {
    eventType := .click
    policy := { preventDefault := true }
    handle := fun _ => some (.activate state)
  }

private def button (state : ButtonState) : Html ButtonMsg :=
  .element ⟨.html, "button"⟩ [] [] [buttonBinding state] [.text (buttonLabel state)]

set_option maxRecDepth 100000 in
theorem button_semantics_reach_wire (state : ButtonState) (encoded : Codec.Value)
    (success : encodeViewValue (button state) = .ok encoded) :
    buttonTextAndEvent? encoded =
      some (buttonLabel state, bindingEventAddress "root" 0) := by
  exact encodeViewValue_singleButton (buttonLabel state) (buttonBinding state) encoded success

set_option maxRecDepth 100000 in
theorem button_wire_event_reaches_same_handler (state : ButtonState) :
    dispatchBindingInput (button state)
      (.event (bindingEventAddress "root" 0) Browser.eventInputEmpty) = [.activate state] := by
  exact dispatchBindingInput_singleButton (buttonBinding state) [.text (buttonLabel state)]
    Browser.eventInputEmpty (.activate state) (by simp [buttonBinding, Browser.eventMessages])

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

def run : IO Unit := do
  for state in [ButtonState.ready, .saved] do
    let _ ← IO.ofExcept (encodeViewValue (button state))
  let encoded ← IO.ofExcept (encodeViewText view)
  ensure ((encoded.splitOn "root/0:event:0").length > 1 && (encoded.splitOn "root/1:control").length > 1)
    "Encoded view omitted binding addresses"
  ensure ((← IO.ofExcept (dispatchBinding view eventInput)) == [.pressed])
    "Click input did not select its Lean handler"
  ensure ((← IO.ofExcept (dispatchBinding view controlInput)) == [.edited "After"])
    "Control input did not preserve its editing snapshot"
  let handlers := compileBindingHandlers view
  ensure ((← IO.ofExcept (dispatchBindingHandlers handlers eventInput)) == [.pressed])
    "Compiled click handler changed its message"
  ensure ((← IO.ofExcept (dispatchBindingHandlers handlers controlInput)) == [.edited "After"])
    "Compiled control handler changed its editing snapshot"
  let immediateEncoded ← IO.ofExcept (encodeViewText immediateView)
  ensure ((immediateEncoded.splitOn "writeClipboard").length > 1 &&
      (immediateEncoded.splitOn "trusted").length > 1)
    "Encoded view omitted declarative immediate rules"
  let immediateHandlers := compileBindingHandlers immediateView
  ensure ((← IO.ofExcept (dispatchBindingHandlers immediateHandlers
      (immediateInput "{\"ok\":true,\"value\":\"\"}"))) == [.immediate "ok"])
    "Immediate success did not reach its retained Lean callback"
  ensure ((← IO.ofExcept (dispatchBindingHandlers immediateHandlers
      (immediateInput "{\"ok\":false,\"error\":\"denied\",\"message\":\"blocked\"}"))) ==
      [.immediate "denied"])
    "Immediate failure did not reach its retained Lean callback"
  let opaqueView : Html Msg := .element ⟨.html, "button"⟩ [] [] [{
    eventType := .click
    handle := fun _ => none
    immediate := .callback fun _ => none
  }] []
  let opaqueEncoded ← IO.ofExcept (encodeViewText opaqueView)
  ensure ((opaqueEncoded.splitOn "immediateCallback").length > 1)
    "Wasm encoding omitted the immediate callback profile requirement"
  let foreignEncoded ← IO.ofExcept (encodeViewText foreignView)
  ensure ((foreignEncoded.splitOn "\"props\":\"alpha\"").length > 1 &&
      (foreignEncoded.splitOn "root:foreign").length > 1)
    "Encoded foreign view omitted typed props or its callback address"
  let foreignHandlers := compileBindingHandlers foreignView
  ensure ((← IO.ofExcept (dispatchBindingHandlers foreignHandlers (foreignInput "beta"))) ==
      [.foreign "beta"])
    "Foreign result did not reach its retained typed Lean callback"
  match dispatchBindingHandlers foreignHandlers
      "{\"kind\":\"foreign\",\"binding\":\"root:foreign\",\"payload\":false}" with
  | .error _ => pure ()
  | .ok _ => throw (IO.userError "Foreign callback accepted a value outside its codec")

end Web.Wasm.Test

#print axioms Web.Wasm.Test.button_semantics_reach_wire
#print axioms Web.Wasm.Test.button_wire_event_reaches_same_handler

def main : IO Unit := Web.Wasm.Test.run
