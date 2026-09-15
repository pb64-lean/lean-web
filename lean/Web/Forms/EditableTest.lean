import Forms.Controls
import Forms.Codec
import Render.Native.Raw
import Render.Serialize

open Web

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

def main : IO Unit := do
  let selection : Forms.DomSelection := {anchor := {path := [0, 0], offset := 2}, focus := {path := [1], offset := 1}}
  let snapshot : Forms.Snapshot := {
    draft := .markup "<strong>Lean</strong> browser"
    domSelection := some selection
    capabilities := {draft := .markup, selection := false}
  }
  let .ok decoded := Forms.Snapshot.decode snapshot.toValue | throw (IO.userError "Editable snapshot decoding failed")
  check (decoded == snapshot) "Editable snapshot lost markup or selection"
  let editing : Forms.EditingState := {snapshot}
  let observed := editing.observe {} {serial := 1, kind := .compositionStart, snapshot}
  let deferred := observed.replace {} {snapshot := {snapshot with draft := .markup "replacement"}, basedOn := 0, revision := 1}
  check (deferred.snapshot.draft == snapshot.draft && deferred.pending.isSome) "Composition did not defer a markup replacement"
  let selected := editing.observe {} {serial := 1, kind := .selection, snapshot := {snapshot with domSelection := none}}
  check (selected.snapshot.domSelection.isNone) "Editable selection observation was ignored"
  let plain : Html Unit := Forms.editableText {identity := "plain", state := {snapshot := {draft := .text "<&>"}}, handle := fun _ => none}
  let .ok plainHtml := Render.html plain | throw (IO.userError "Plain editable SSR failed")
  check (plainHtml.contains "contenteditable=\"plaintext-only\">&lt;&amp;&gt;</pre>") "Plain editable SSR was not escaped"
  let rich : Html Unit := Forms.editableMarkup {identity := "rich", state := editing, handle := fun _ => none} .deliberatelyTrusted
  check rich.validate.isEmpty "The rich editable helper produced an invalid view"
  let .ok richHtml := Render.html rich (Render.Native.options {}) | throw (IO.userError "Rich editable SSR failed")
  check (richHtml.contains "contenteditable=\"true\"><strong>Lean</strong> browser</div>") "Rich editable SSR did not use the fragment parser"
  check (!(Render.html rich).isOk) "Rich editable SSR bypassed the server markup resolver"
  let mismatched : Html Unit := Forms.editableText {identity := "wrong", state := editing, handle := fun _ => none}
  check (!(Render.html mismatched).isOk) "Plain editing accepted a markup snapshot"
