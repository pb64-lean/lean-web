import Wasm.CapturedBindings
import Wasm.Runtime

open Web Web.Wasm

private def view (captured : Nat) : Html Nat := .element ⟨.html, "button"⟩ [] [] [{
  eventType := .click
  handle := fun _ => none
  immediate := .callback fun _ => some {
    operation := .writeClipboard (toString captured)
    success := fun _ => some captured
    failure := fun _ _ => none
  }
}] [.text (toString captured)]

private def outcome : String :=
  "{\"kind\":\"immediateCallback\",\"binding\":\"root:event:0\",\"payload\":{\"event\":{},\"outcome\":{\"ok\":true,\"value\":\"\"}}}"

private def check (value : Bool) (message : String) : IO Unit :=
  unless value do throw (IO.userError message)

def main : IO Unit := do
  let first ← IO.ofExcept <| ({} : Runtime.Presentation Nat Nat).retain 2 7 (view 7) (← IO.ofExcept (encodeViewValue (view 7)))
  let presented ← IO.ofExcept (first.presented 1)
  let some (_, handler) := presented.bindings.find? "root:event:0" | throw (IO.userError "Missing binding")
  let captured ← IO.ofExcept <| ({} : CapturedBindings Nat).capture 1 1 "child:1" [handler] "root:event:0" true
  let mut state := first
  for index in [:64] do
    state ← IO.ofExcept (state.retain 2 index (view index) (← IO.ofExcept (encodeViewValue (view index))))
  check (!((state.presented 1).isOk)) "The test did not expire the original presentation"
  check (state.presentedViews.size == 2 && captured.entries.size == 1) "Retention grew with updates"
  let (consumed, messages) ← IO.ofExcept (captured.dispatch 1 outcome)
  check (messages == [7] && consumed.entries.isEmpty) "Delayed result lost the captured state or remained retained"
  let (_, repeated) ← IO.ofExcept (consumed.dispatch 1 outcome)
  check repeated.isEmpty "A one-shot capture delivered twice"
  let removed := captured.retain (fun scope => scope != "child:1")
  let (_, late) ← IO.ofExcept (removed.dispatch 1 outcome)
  check (late.isEmpty && removed.entries.isEmpty) "Removed owner delivered a stale completion"
  check (!(captured.capture 1 2 "child:1" [handler] "root:event:0" true).isOk) "Capture limit was exceeded"
  check (!(consumed.capture 1 1 "child:2" [handler] "root:event:0" true).isOk) "An old token was reused after remount"
  let mut defaultHistory := first
  for index in [:64] do
    defaultHistory ← IO.ofExcept (defaultHistory.retain 1025 index (view index) (← IO.ofExcept (encodeViewValue (view index))))
  check (defaultHistory.presentedViews.size == 65) "The default in-flight history was not retained"
  let settled ← IO.ofExcept (defaultHistory.acknowledge defaultHistory.bindingGeneration)
  check (settled.presentedViews.size == 1) "Acknowledgement retained unnecessary default history"
  let repeatedAck ← IO.ofExcept (settled.acknowledge 1)
  check (repeatedAck.presentedViews.size == 1) "An old acknowledgement restored expired history"
  check (!(settled.acknowledge (settled.bindingGeneration + 1)).isOk) "A future acknowledgement was accepted"
