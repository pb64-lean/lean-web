import Html.ImmediateTheorems

open Web.Html Web.Html.Immediate

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def number (text : String) : Except String Nat :=
  match text.toNat? with | some value => .ok value | none => .error "Expected a natural number"

private def capability : Capability Nat Nat Nat :=
  ⟨"example.counter", toString, number, number⟩

private def request : Request String :=
  .make (.extension capability 12) fun result => some <| match result with
    | .ok value => s!"value:{value + 1}"
    | .error (.application value) => s!"domain:{value}"
    | .error (.invalidResult _) => "invalid"
    | .error (.browser .denied) => "denied"
    | .error (.browser _) => "browser"

def main : IO Unit := do
  ensure (request.operation == .extension "example.counter" "12") "Extension arguments were not encoded"
  ensure (request.success "40" == some "value:41") "The typed successful result was not decoded"
  ensure (request.success "bad" == some "invalid") "Malformed success bypassed decoding"
  ensure (request.failure "application" "7" == some "domain:7") "The typed application error was not decoded"
  ensure (request.failure "application" "bad" == some "invalid") "Malformed domain error bypassed decoding"
  ensure (request.failure "denied" "" == some "denied") "Browser denial lost its distinct outcome"
  let binding : EventBinding String := {
    eventType := .click
    handle := fun _ => some "trigger"
    immediate := .callback fun event => if event.facts.trusted then some request else none }
  let mapped := binding.map ("mapped:" ++ ·)
  let payload : ClickData := { facts := { trusted := true }, button := 0 }
  ensure (mapped.handle payload == some "mapped:trigger") "Mapping lost the triggering message"
  let .callback select := mapped.immediate | throw (IO.userError "Mapping changed the action selector kind")
  let some chosen := select payload | throw (IO.userError "The action selector lost its event payload")
  ensure (chosen.success "40" == some "mapped:value:41") "Mapping lost the successful outcome"
  ensure (chosen.failure "denied" "" == some "mapped:denied") "Mapping lost the failed outcome"
  ensure ((select { payload with facts := {} }).isNone) "The selector ignored the event snapshot"

  let dynamic := Rule.make (ActionTemplate.writeClipboard
    (Text.literal "trusted=" ++ Text.field .trusted)) (fun result => some <| match result with
      | .ok _ => "copied"
      | .error _ => "copy failed") .trusted
  let dynamicRequest := dynamic.request fun
    | .trusted => some "true"
    | _ => none
  ensure (dynamicRequest.operation == .writeClipboard "trusted=true")
    "A declarative action did not preserve its event input"
  ensure (dynamicRequest.success "" == some "copied") "A declarative action lost its typed result"

  ensure ((Pattern.star .digit).matches "123456") "Digit repetition rejected valid input"
  ensure (!(Pattern.star .digit).matches "12x") "Digit repetition accepted invalid input"
  ensure ((Pattern.star (.optional (.literal "🦀"))).matches "🦀🦀") "Nullable Unicode repetition failed"
  ensure (!(Pattern.star (.literal "")).matches "x") "Nullable repetition did not terminate correctly"
  let decimal : Pattern := .sequence [.optional (.literal "-"), .some .digit,
    .optional (.sequence [.literal ".", .some .digit])]
  ensure (decimal.matches "-12.50" && decimal.matches "0" && !decimal.matches ".5" && !decimal.matches "1.")
    "A composed pattern did not match its complete input"
  let invalid : Predicate := { all := [.notMatching .data (.star .digit), .not (.equals .composing "true")] }
  ensure (invalid.matches fun | .data => some "a" | .composing => some "false" | _ => none)
    "Conditional edit rejection lost its input"
  ensure (!(invalid.matches fun _ => none)) "An absent insertion was treated as invalid text"
  let transfer := (ActionTemplate.sequence [.preventDefault, .setTransferData .drag "text/plain" (.field .data)]).operation
  ensure (transfer.evaluate (fun | .data => some "resource" | _ => none) ==
    .sequence [.preventDefault, .setTransferData .drag "text/plain" "resource"])
    "An immediate sequence lost operation order or event input"
