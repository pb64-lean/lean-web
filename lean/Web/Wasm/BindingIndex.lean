import Wasm.Input
import Std.Data.TreeMap.Basic

namespace Web.Wasm

def BindingHandler.address : BindingHandler Msg → String
  | .event address _ | .control address _ | .form address _ | .foreign address _ => address

def ownBindingHandlers (path : String) : Html Msg → List (BindingHandler Msg)
  | .element _ _ _ events _ =>
      events.mapIdx fun index binding => .event (bindingEventAddress path index) binding
  | .control binding _ => [.control (bindingControlAddress path) binding]
  | .form binding _ => [.form (bindingFormAddress path) binding]
  | .foreign _ binding => binding.handle.map (.foreign (bindingForeignAddress path)) |>.toList
  | _ => []

inductive BindingIndex (Msg : Type) where
  | node (own : Std.TreeMap String (String × BindingHandler Msg))
      (children : Array (BindingIndex Msg))

namespace BindingIndex

def empty : BindingIndex Msg := .node {} #[]

def layer (scope : String) (handlers : List (BindingHandler Msg))
    (children : Array (BindingIndex Msg)) : BindingIndex Msg :=
  .node (handlers.foldl (fun index handler => index.insert handler.address (scope, handler)) {}) children

def ofHandlers (handlers : List (BindingHandler Msg))
    (scopes : List (String × String)) : BindingIndex Msg :=
  let scopes := scopes.foldl (fun index (address, scope) => index.insert address scope)
    ({} : Std.TreeMap String String)
  .node (handlers.foldl (fun index handler => index.insert handler.address
    (scopes[handler.address]?.getD "component:root", handler)) {}) #[]

private def findAt (address : String) (segments : List Nat) (index : BindingIndex Msg) :
    Option (String × BindingHandler Msg) :=
  match index with
  | .node own children =>
      match own[address]? with
      | some found => some found
      | none => do
          let segment :: rest := segments | none
          let child ← children[segment]?
          findAt address rest child
termination_by segments

def find? (index : BindingIndex Msg) (address : String) : Option (String × BindingHandler Msg) := do
  let path := (address.splitOn ":").headD ""
  let segments ← (path.splitOn "/").drop 1 |>.mapM String.toNat?
  findAt address segments index

def dispatch (index : BindingIndex Msg) (source : String) : Except String (List Msg) := do
  let input ← decodeBindingInput source
  let some (_, handler) := index.find? input.address | return []
  handler.messages input

def selectImmediate (index : BindingIndex Msg) (selection : ImmediateSelection) : Except String Codec.Value := do
  let some (_, handler) := index.find? selection.binding
    | throw "The immediate event binding is unavailable"
  selectImmediateBinding [handler] selection

end BindingIndex
end Web.Wasm
