import Wasm.Tree

open Web Web.Runtime Web.Wasm

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def replace (source : Codec.Value) (path : List ViewUpdate.Segment)
    (value : Codec.Value) : Except String Codec.Value := do
  match path, source with
  | [], _ => return value
  | .index index :: rest, .array children =>
      let some child := children[index]? | throw "Missing child"
      return .array (children.set index (← replace child rest value))
  | .field name :: rest, .object fields =>
      let some (_, child) := fields.find? (·.1 == name) | throw "Missing field"
      let updated ← replace child rest value
      return .object (fields.map fun (key, child) => (key, if key == name then updated else child))
  | _, _ => throw "Invalid patch path"

private def applyChanges (source : Codec.Value) (changes : List ViewUpdate.Change) :=
  changes.foldlM (fun source change => replace source change.path change.value) source

abbrev family := TreeFamily.simple Bool (fun flag => if flag then "row" else "app")
  (by intro a b h; cases a <;> cases b <;> simp_all)
  (fun _ => Nat) (fun _ => Nat) (fun _ => Nat) (fun _ => Nat)

private def button (state : Nat) : Html Nat := .element ⟨.html, "button"⟩ [] [] [{
  eventType := .click, handle := fun _ => some 1,
  immediate := .callback fun _ => some {
    operation := .writeClipboard (toString state)
    success := fun _ => some state
    failure := fun _ _ => none
  }
}] [.text (toString state)]

private def program : TreeProgram family EffectSig.empty := ({
  component := fun kind => {
    init := fun _ => 0
    receive := fun _ _ state => .stay state
    update := fun _ state value => { state := state + value, outputs := if kind then [state + value] else [] }
    view := fun count state => if kind then .html (.fragment [button state,
      .foreign { identity := "data", adapter := "data", host := ⟨.html, "div"⟩ }
        { props := .object [("kind", .string "component"), ("slot", .string "payload")] }]) else
      let keys := if state % 4 == 1 then (List.range count).reverse
        else if state % 4 == 2 then (List.range count).drop 1 else List.range count
      .fragment (keys.map fun index => .child
        ⟨"rows", toString index, true, trivial, index, fun value => state * 100 + value⟩)
  }
} : TreeProgram family EffectSig.empty).memoizeProps true

private def signature (input : TreeInput family) : Bool × InstanceRef × Nat :=
  (input.kind, input.target, match input.value with | .message message => message | .props props => props)

private def compare (runtime : TreeRuntime family EffectSig.empty)
    (previous : Option (PreparedView (TreeInput family)) := none) : IO (PreparedView (TreeInput family)) := do
  let (prepared, changes) ← IO.ofExcept (PreparedView.prepareTree runtime previous)
  if let some previous := previous then
    check ((← IO.ofExcept (applyChanges previous.value changes)) == prepared.value)
      "Prepared tree patches differ from the complete encoded view"
  let full := runtime.tree.rendered.map TreeMessage.input
  check (prepared.value == (← IO.ofExcept (Web.Wasm.Tree.viewValue runtime full)))
    "Prepared owner/path encoding differs from full tree encoding"
  for handler in compileBindingHandlers full do
    let input := BindingInput.event handler.address Browser.eventInputEmpty
    let some (_, retained) := prepared.bindings.find? handler.address
      | throw (IO.userError "A tree handler is missing")
    let expected ← IO.ofExcept (handler.messages input)
    let actual ← IO.ofExcept (retained.messages input)
    check (actual.map signature == expected.map signature) "A tree binding changed its owner or message"
  return prepared

private def advance (runtime : TreeRuntime family EffectSig.empty) (input : TreeInput family) :
    IO (TreeRuntime family EffectSig.empty) := do
  let next := (runtime.enqueue input).step program 128
  match next.progress with
  | .committed => return next.runtime
  | other => throw (IO.userError (reprStr other))

private def rootInput (runtime : TreeRuntime family EffectSig.empty) (message : Nat) : TreeInput family :=
  ⟨false, runtime.tree.reference, .message message, none, .ok []⟩

private def nestedForms : TreeProgram family EffectSig.empty := ({
  component := fun kind => {
    init := fun _ => 0
    receive := fun _ _ state => .stay (state + 1000)
    update := fun _ state value => .stay (state + value)
    view := fun depth state =>
      if !kind then .form { identity := "outer", handle := fun _ => 0 } []
        [ .child ⟨"groups", "edited", true, trivial, 1, id⟩,
          .child ⟨"groups", "unchanged", true, trivial, 1, id⟩ ]
      else if depth > 0 then .fragment [
        .html (.text (toString state)),
        .child ⟨"fields", "field", true, trivial, depth - 1, id⟩]
      else .html (.control {
        identity := "editor"
        state := { snapshot := { draft := .text (toString state) } }
        handle := fun _ => some (state + 1)
      } (.element ⟨.html, "input"⟩ [] [] [] []))
  }
} : TreeProgram family EffectSig.empty).memoizeProps true

private def nestedFormDelivery : IO Unit := do
  let (initial, _) ← IO.ofExcept ((TreeRuntime.initialize nestedForms 128 31 100 false 0).mapError reprStr)
  let before ← compare initial
  let [group, sibling] := initial.tree.children | throw (IO.userError "Missing form groups")
  let [field] := group.children | throw (IO.userError "Missing nested form field")
  let version := fun (runtime : TreeRuntime family EffectSig.empty) reference =>
    (runtime.owners.scope? reference).map (·.renderVersion)
  let delivery : TreeInput family :=
    ⟨false, initial.tree.reference, .message 0, none, .ok [⟨true, field.reference, 7⟩]⟩
  let updated := (initial.enqueue delivery).step nestedForms 128
  check (match updated.progress with | .committed => true | _ => false)
    "Nested form delivery failed"
  let after ← compare updated.runtime (some before)
  let [updatedGroup, _] := updated.runtime.tree.children | throw (IO.userError "Missing updated form groups")
  let [updatedField] := updatedGroup.children | throw (IO.userError "Missing updated form field")
  check (updatedField.state? true == some 7 && updatedGroup.state? true == some 0)
    "Refreshing a deferred ancestor changed component state or called receive"
  check (version updated.runtime group.reference != version initial group.reference)
    "A changed grandchild left its memoized ancestor's render version unchanged"
  check (version updated.runtime sibling.reference == version initial sibling.reference)
    "A deferred form delivery invalidated an unrelated memoized sibling"
  let source ← IO.ofExcept (serializeViewValue after.value)
  check ((source.splitOn "\"value\":\"7\"").length > 1)
    "The final form view retained stale descendant control state"
  let some (_, handler) := after.bindings.find? "root:form"
    | throw (IO.userError "Missing prepared form binding")
  let [message] ← IO.ofExcept (handler.messages (.form handler.address (.submit { controls := [{
    identity := "editor", owner := some field.reference.formOwner
    observation := ⟨2, .edit, { draft := .text "8" }, "insertText", some "8"⟩
  }] }))) | throw (IO.userError "Missing form submission")
  check (match message.before with
    | .ok [delivery] => delivery.target == field.reference && delivery.value == 8
    | _ => false) "The form index retained an old descendant observation handler"

private def authoredBoundary : IO Unit := do
  let program := program.withView false fun _ state => .fragment [
    .html (.component ⟨"rows", "row", "0"⟩ (button state)),
    .child ⟨"rows", "0", true, trivial, 0, id⟩]
  let (initial, _) ← IO.ofExcept ((TreeRuntime.initialize program 128 61 100 false 0).mapError reprStr)
  let before ← compare initial
  let updated := (initial.enqueue (rootInput initial 3)).step program 128
  check (match updated.progress with | .committed => true | _ => false)
    "Parent update with an authored component boundary failed"
  let after ← compare updated.runtime (some before)
  check (after.value != before.value) "An authored component borrowed a live child's version"
  let input := BindingInput.immediateCallback "root/0/0:event:0" Browser.eventInputEmpty
    (.success "")
  let some (_, handler) := after.bindings.find? "root/0/0:event:0"
    | throw (IO.userError "Missing authored component callback")
  let [message] ← IO.ofExcept (handler.messages input)
    | throw (IO.userError "Missing authored component callback message")
  check (signature message == (false, initial.tree.reference, 3))
    "An authored component retained a stale callback beside a matching child placement"

def main : IO Unit := do
  nestedFormDelivery
  authoredBoundary
  let (initial, _) ← IO.ofExcept ((TreeRuntime.initialize program 128 11 100 false 3).mapError reprStr)
  let before ← compare initial
  let source ← IO.ofExcept (serializeViewValue before.value)
  check ((source.splitOn "\"props\":{\"kind\":\"component\",\"slot\":\"payload\"}").length == 4)
    "Owner annotation changed opaque foreign payload data"
  let some first := initial.tree.children.head? | throw (IO.userError "Missing child")
  let oldVersion := (initial.owners.scope? first.reference).map (·.renderVersion)
  let moved ← advance initial (rootInput initial 1)
  check ((moved.owners.scope? first.reference).map (·.renderVersion) == oldVersion)
    "A memoized child's semantic view changed on parent output replacement"
  let movedView ← compare moved (some before)
  let some (_, retained) := before.bindings.find? "root/0/0/0:event:0"
    | throw (IO.userError "Missing retained child callback")
  let [message] ← IO.ofExcept (retained.messages (.event retained.address Browser.eventInputEmpty))
    | throw (IO.userError "Missing retained child message")
  let childUpdated ← advance moved message
  let childView ← compare childUpdated (some movedView)
  let output := childUpdated.step program 128
  check (output.runtime.tree.state? false == some 102)
    "Memoization retained a replaced parent output callback"
  let removedView ← compare output.runtime (some childView)
  check (!output.runtime.owners.isLive first.reference) "Removed child owner remained live"
  let restored ← advance output.runtime (rootInput output.runtime 1)
  let _ ← compare restored (some removedView)
  let some fresh := restored.tree.children.find? (fun node => node.reference.path == first.reference.path)
    | throw (IO.userError "Missing remounted child")
  check (fresh.reference != first.reference && fresh.state? true == some 0)
    "Remount reused the removed child's identity or state"
  let ignored := (restored.enqueue message).step program 128
  check (match ignored.progress with | .ignored => true | _ => false)
    "A removed owner's retained callback reached its replacement"
  let invalid := program.withView false fun _ _ =>
    .keyed "duplicate" [("key", .html (button 1)), ("key", .html (button 2))]
  let rejected := (restored.enqueue (rootInput restored 1)).step invalid 128
  check (match rejected.progress with | .failed (.invalidHtml _ _) => true | _ => false)
    "Own validation lost duplicate-key errors beside retained descendants"
  IO.println "Prepared tree ownership, parent outputs, moves, removal, remount, and validation passed"
