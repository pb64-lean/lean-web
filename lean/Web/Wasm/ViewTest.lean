import Wasm.Input
import Forms.Controls

namespace Web.Wasm.Test

inductive Msg where
  | pressed
  | edited (value : String)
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

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

def run : IO Unit := do
  let encoded ← IO.ofExcept (encodeViewText view)
  ensure ((encoded.splitOn "root/0:event:0").length > 1 && (encoded.splitOn "root/1:control").length > 1)
    "Encoded view omitted binding addresses"
  ensure ((← IO.ofExcept (dispatchBinding view eventInput)) == [.pressed])
    "Click input did not select its Lean handler"
  ensure ((← IO.ofExcept (dispatchBinding view controlInput)) == [.edited "After"])
    "Control input did not preserve its editing snapshot"

end Web.Wasm.Test

def main : IO Unit := Web.Wasm.Test.run
