import Core.Transition
import Html.Model

open Lean

namespace Web.Syntax

declare_syntax_cat componentField
scoped syntax ident ":=" term : componentField
scoped syntax (name := componentCommand) "component!" ident "where"
  ppLine withPosition((colGe componentField)*) : command

-- Sibling definitions keep authored State, Msg, and view references in the caller namespace.
private def emitDefinition (name : TSyntax `ident) (suffix : String)
    (type value : TSyntax `term) (abbreviation : Bool := false) : MacroM (Array Syntax) := do
  let sibling := mkIdentFrom name (Name.mkSimple (name.getId.toString ++ "__" ++ suffix))
  let exposed := mkIdentFrom name (name.getId ++ Name.mkSimple suffix)
  if abbreviation then
    pure #[(← `(abbrev $sibling : $type := $value)), (← `(abbrev $exposed : $type := $sibling))]
  else
    pure #[(← `(def $sibling : $type := $value)), (← `(def $exposed : $type := $sibling))]

private def elaborateComponent (name : TSyntax `ident)
    (fields : Array (TSyntax `componentField)) : MacroM Syntax := do
  if !(match name.getId with | .str .anonymous _ => true | _ => false) then
    Macro.throwErrorAt name "A component name must be unqualified; use a namespace block around the command"
  let allowed := ["effects", "props", "state", "messages", "outputs", "init", "activate", "receive", "update", "view", "viewType"]
  let mut entries : List (String × TSyntax `term) := []
  for field in fields do
    let `(componentField| $key:ident := $value) := field |
      Macro.throwErrorAt field "Expected a component field"
    let keyName := key.getId.eraseMacroScopes.toString
    if !allowed.contains keyName then Macro.throwErrorAt key s!"Unknown component field '{keyName}'"
    if entries.any (·.1 == keyName) then Macro.throwErrorAt key s!"Duplicate component field '{keyName}'"
    entries := entries ++ [(keyName, value)]
  let required := fun key => do
    match entries.find? (·.1 == key) with
    | some entry => pure entry.2
    | none => Macro.throwErrorAt name s!"Missing component field '{key}'"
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
  let viewType := symbol "View"
  let viewTypeValue ← match entries.find? (·.1 == "viewType") with
    | some entry => pure entry.2
    | none => `(Web.Html $messages)
  let initName := symbol "init"
  let activate := symbol "activate"
  let receive := symbol "receive"
  let update := symbol "update"
  let view := symbol "view"
  let component := symbol "component"
  let identity := symbol "identity"
  let action := symbol "action"
  let identityValue := Syntax.mkStrLit ((← Macro.getCurrNamespace) ++ name.getId).toString
  let mut commands : Array Syntax := #[]
  commands := commands ++ (← emitDefinition name "effects" (← `(Web.EffectSig)) effectsValue true)
  commands := commands ++ (← emitDefinition name "Props" (← `(Type)) propsValue true)
  commands := commands ++ (← emitDefinition name "State" (← `(Type)) stateValue true)
  commands := commands ++ (← emitDefinition name "Msg" (← `(Type)) messagesValue true)
  commands := commands ++ (← emitDefinition name "Output" (← `(Type)) outputsValue true)
  commands := commands ++ (← emitDefinition name "View" (← `(Type)) viewTypeValue true)
  commands := commands ++ (← emitDefinition name "init" (← `($props → $state)) initValue)
  commands := commands ++ (← emitDefinition name "activate" (← `($props → $state → Web.Plan $effects $messages)) activateValue)
  commands := commands ++ (← emitDefinition name "receive" (← `($props → $props → $state → Web.Step $effects $state $messages $outputs)) receiveValue)
  commands := commands ++ (← emitDefinition name "update" (← `($props → $state → $messages → Web.Step $effects $state $messages $outputs)) updateValue)
  commands := commands ++ (← emitDefinition name "view" (← `($props → $state → $viewType)) viewValue)
  commands := commands.push (← `(def $identity : String := $identityValue))
  commands := commands.push (← `(def $action (name : String) : Web.OperationKey := ⟨$identity ++ "/" ++ name⟩))
  commands := commands.push (← `(def $component : Web.Component $effects $props $state $messages $outputs $viewType := {
    init := $initName, activate := $activate, receive := $receive, update := $update, view := $view }))
  pure (mkNullNode commands)

macro_rules
  | `(component! $name:ident where $fields*) => elaborateComponent name fields

end Web.Syntax
