import Wasm.Dom

namespace Web.Wasm.DomTest

open LeanWasm.Browser

private def target : Handle := ⟨4, 2⟩

private def handler (source : String) : Browser.effects.Handler
  | .domCall _ (.read _) | .domCall _ (.invoke ..) | .domCall _ .getSelection => .ok source
  | .domCall _ (.write ..) | .domCall _ (.setSelection _) => .ok ()
  | _ => .error {code := .unavailable, message := "Unexpected browser operation"}

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

def run : IO Unit := do
  ensure (match Task.run 3 (handler "400") (Dom.read target Dom.clientHeight) with
    | some (.ok 400) => true | _ => false)
    "Typed DOM property did not decode"
  ensure (match Task.run 3 (handler "null") (Dom.read target Dom.clientHeight) with
    | some (.error error) => error.code == .malformed | _ => false) "Property codec failure was lost"
  ensure (match Task.run 3 (handler "null") (Dom.invoke target Dom.pause ()) with
    | some (.ok ()) => true | _ => false)
    "Void method did not decode null"
  let method : Dom.Method Nat String := .oneArg "itemName" (.json Nat) (.json String)
  ensure (method.arguments.encode 7 == "[7]") "Method argument was not an array"
  ensure (match Task.run 3 (handler "\"seventh\"") (Dom.invoke target method 7) with
    | some (.ok "seventh") => true | _ => false)
    "Typed DOM method did not decode"
  let invalid : Dom.Method Nat Unit := ⟨"bad", .json Nat, .unit⟩
  ensure (match Task.run 1 (handler "null") (Dom.invoke target invalid 7) with
    | some (.error error) => error.code == .malformed | _ => false) "Non-array method arguments were accepted"
  let selection : Dom.Selection := {anchor := {path := #[0], offset := 4}, focus := {path := #[0], offset := 1}}
  ensure (match Task.run 3 (handler (Lean.toJson (some selection)).compress) (Dom.getSelection target) with
    | some (.ok (some actual)) => actual == selection | _ => false)
    "Selection paths or direction changed"
  ensure (match Task.run 3 (handler "null") (Dom.getSelection target) with
    | some (.ok none) => true | _ => false)
    "Absent selection was not preserved"
  let setter := Dom.setSelection target selection
  ensure (match setter with
    | .request (.domCall actual (.setSelection actualSelection)) _ =>
      actual == target && actualSelection.anchor.path == #[0] && actualSelection.anchor.offset == 4 &&
        actualSelection.focus.offset == 1
    | _ => false) "Selection setter changed its target or direction"
  let property : Dom.Property (Array String) := ⟨"selectedItems", .array (.json String)⟩
  ensure (match Task.run 3 (handler "[\"λ\",\"🙂\"]") (Dom.read target property) with
    | some (.ok actual) => actual == #["λ", "🙂"] | _ => false)
    "Custom structured property codec failed"

end Web.Wasm.DomTest

def main : IO Unit := Web.Wasm.DomTest.run
