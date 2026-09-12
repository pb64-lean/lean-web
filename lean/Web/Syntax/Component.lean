import Lean
import Core.Transition
import Html.Model

open Lean Elab Command

namespace Web.Syntax

declare_syntax_cat componentField
scoped syntax ident ":=" term : componentField
scoped syntax (name := componentCommand) "component!" ident "where"
  ppLine withPosition((colGe componentField)*) : command

-- Sibling definitions keep authored State, Msg, and view references in the caller namespace.
private def emitDefinition (name : TSyntax `ident) (suffix : String)
    (type value : TSyntax `term) (abbreviation : Bool := false) : CommandElabM Unit := do
  let sibling := mkIdentFrom name (Name.mkSimple (name.getId.toString ++ "__" ++ suffix))
  let exposed := mkIdentFrom name (name.getId ++ Name.mkSimple suffix)
  if abbreviation then
    elabCommand (← `(abbrev $sibling : $type := $value))
    elabCommand (← `(abbrev $exposed : $type := $sibling))
  else
    elabCommand (← `(def $sibling : $type := $value))
    elabCommand (← `(def $exposed : $type := $sibling))

@[command_elab componentCommand] def elaborateComponent : CommandElab := fun stx => do
  let `(component! $name:ident where $fields*) := stx | throwUnsupportedSyntax
  if name.getId.getPrefix != .anonymous then
    throwErrorAt name "A component name must be unqualified; use a namespace block around the command"
  let allowed := ["effects", "props", "state", "messages", "outputs", "init", "activate", "receive", "update", "view"]
  let mut entries : List (String × TSyntax `term) := []
  for field in fields do
    let `(componentField| $key:ident := $value) := field | throwUnsupportedSyntax
    let keyName := key.getId.toString
    if !allowed.contains keyName then throwErrorAt key "Unknown component field '{keyName}'"
    if entries.any (·.1 == keyName) then throwErrorAt key "Duplicate component field '{keyName}'"
    entries := entries ++ [(keyName, value)]
  let required := fun key => do
    match entries.find? (·.1 == key) with
    | some entry => pure entry.2
    | none => throwErrorAt name "Missing component field '{key}'"
  let effectsValue ← required "effects"
  let propsValue ← required "props"
  let stateValue ← required "state"
  let messagesValue ← required "messages"
  let outputsValue ← required "outputs"
  let initValue ← required "init"
  let receiveValue ← required "receive"
  let updateValue ← required "update"
  let viewValue ← required "view"
  let activateValue ← match entries.find? (·.1 == "activate") with
    | some entry => pure entry.2
    | none => `(fun _ _ => Web.Plan.empty)
  let symbol := fun suffix => mkIdentFrom name (name.getId ++ Name.mkSimple suffix)
  let effects := symbol "effects"
  let props := symbol "Props"
  let state := symbol "State"
  let messages := symbol "Msg"
  let outputs := symbol "Output"
  let initName := symbol "init"
  let activate := symbol "activate"
  let receive := symbol "receive"
  let update := symbol "update"
  let view := symbol "view"
  let component := symbol "component"
  let identity := symbol "identity"
  let action := symbol "action"
  let identityValue := Syntax.mkStrLit ((← getCurrNamespace) ++ name.getId).toString
  emitDefinition name "effects" (← `(Web.EffectSig)) effectsValue true
  emitDefinition name "Props" (← `(Type)) propsValue true
  emitDefinition name "State" (← `(Type)) stateValue true
  emitDefinition name "Msg" (← `(Type)) messagesValue true
  emitDefinition name "Output" (← `(Type)) outputsValue true
  emitDefinition name "init" (← `($props → $state)) initValue
  emitDefinition name "activate" (← `($props → $state → Web.Plan $effects $messages)) activateValue
  emitDefinition name "receive" (← `($props → $props → $state → Web.Step $effects $state $messages $outputs)) receiveValue
  emitDefinition name "update" (← `($props → $state → $messages → Web.Step $effects $state $messages $outputs)) updateValue
  emitDefinition name "view" (← `($props → $state → Web.Html $messages)) viewValue
  elabCommand (← `(def $identity : String := $identityValue))
  elabCommand (← `(def $action (name : String) : Web.OperationKey := ⟨$identity ++ "/" ++ name⟩))
  elabCommand (← `(def $component : Web.Component $effects $props $state $messages $outputs (Web.Html $messages) := {
    init := $initName, activate := $activate, receive := $receive, update := $update, view := $view }))

end Web.Syntax
