import Runtime.TreeComposition
import Syntax.Component
import Lean.Parser.Command

open Lean

namespace Web.Syntax

private abbrev componentEffects (_ : Component effects Props State Msg Output View) : EffectSig := effects
private abbrev componentProps (_ : Component effects Props State Msg Output View) : Type := Props
private abbrev componentState (_ : Component effects Props State Msg Output View) : Type := State
private abbrev componentMsg (_ : Component effects Props State Msg Output View) : Type := Msg
private abbrev componentOutput (_ : Component effects Props State Msg Output View) : Type := Output
private abbrev componentFor (effects : EffectSig)
    (value : Component effects Props State Msg Output View) := value

private abbrev treeEffects (_ : Runtime.TreeComponent effects) : EffectSig := effects

declare_syntax_cat familyField
scoped syntax ident ":=" term : familyField
scoped syntax ident "from" term : familyField
scoped syntax ident "where" ppLine withPosition((colGe componentField)+) : familyField
scoped syntax (name := componentFamilyCommand) "component_family!" ident "where"
  ppLine withPosition((colGe familyField)+) : command

private def elaborateFamily (name : TSyntax `ident)
    (fields : Array (TSyntax `familyField)) : MacroM Syntax := do
  if !(match name.getId with | .str .anonymous _ => true | _ => false) then
    Macro.throwErrorAt name "A component family name must be unqualified; use a namespace block"
  let kind := mkIdentFrom name (name.getId ++ `Kind)
  let kindName := mkIdentFrom name (name.getId ++ `kindName)
  let family := mkIdentFrom name (name.getId ++ `family)
  let program := mkIdentFrom name (name.getId ++ `program)
  let child := mkIdentFrom name (name.getId ++ `child)
  let effects := mkIdentFrom name (name.getId ++ `effects)
  let mut keys : Array (TSyntax `ident) := #[]
  let mut constructors : Array (TSyntax ``Lean.Parser.Command.ctor) := #[]
  let mut patterns : Array (TSyntax `term) := #[]
  let mut labels : Array (TSyntax `term) := #[]
  let mut values : Array (TSyntax `term) := #[]
  let mut recoveries : Array (TSyntax `term) := #[]
  let mut embeddings : Array Syntax := #[]
  let mut signatures : Array (Array (TSyntax `term)) := #[]
  let mut definitions : Array Syntax := #[]
  let mut commands : Array Syntax := #[]
  for field in fields do
    let (key, external, inlineFields, composite) ← match field with
      | `(familyField| $key:ident := $value) => pure (key, some value, #[], false)
      | `(familyField| $key:ident from $value) => pure (key, some value, #[], true)
      | `(familyField| $key:ident where $componentFields:componentField*) => pure (key, none, componentFields, false)
      | _ => Macro.throwUnsupported
    if keys.any (·.getId == key.getId) then
      Macro.throwErrorAt key "Duplicate component name"
    if !(match key.getId with | .str .anonymous _ => true | _ => false) then
      Macro.throwErrorAt key "A component name must be unqualified"
    let saved := mkIdentFrom name (Name.mkSimple (name.getId.toString ++ "__" ++ key.getId.toString))
    let constructor := if composite then mkIdentFrom key (key.getId.appendAfter "Kind") else key
    let symbol := mkIdentFrom key (kind.getId ++ constructor.getId)
    let inner := mkIdentFrom key `inner
    let pattern ← if composite then `($symbol $inner) else `($symbol)
    keys := keys.push key
    if composite then
      constructors := constructors.push (← `(Lean.Parser.Command.ctor| | $constructor:ident ($inner : ($saved).family.Kind)))
      labels := labels.push (← `($(quote (key.getId.toString ++ ":")) ++ ($saved).family.kindName $inner))
    else
      constructors := constructors.push (← `(Lean.Parser.Command.ctor| | $constructor:ident))
      labels := labels.push (quote key.getId.toString)
    patterns := patterns.push pattern
    if let some value := external then
      if let some first := signatures[0]? then
        if composite then
          commands := commands.push (← `(abbrev $saved : Web.Runtime.TreeComponent $(first[0]!) := $value))
        else
          commands := commands.push (← `(abbrev $saved := componentFor $(first[0]!) $value))
      else
        commands := commands.push (← `(abbrev $saved := $value))
      if composite then
        signatures := signatures.push #[← `(treeEffects $saved), ← `(($saved).family.Props $inner),
          ← `(($saved).family.State $inner), ← `(($saved).family.Msg $inner), ← `(($saved).family.Output $inner)]
        let embedding := mkIdentFrom key (name.getId ++ key.getId ++ `embedding)
        let root := mkIdentFrom key (kind.getId ++ key.getId)
        embeddings := embeddings.push (← `(abbrev $root : $kind := $symbol ($saved).root))
        embeddings := embeddings.push (← `(def $embedding : Web.Runtime.TreeEmbedding ($saved).family $family where
          kind := $symbol
          kind_injective := by intro a b equal; cases equal; rfl
          props _ := rfl
          state _ := rfl
          message _ := rfl
          output _ := rfl
          slot k := ($saved).family.slotName k
          key k slot := ($saved).family.keyName k slot
          allowed _ _ _ _ := trivial))
        values := values.push (← `(($embedding).component ($saved).program $inner))
        recoveries := recoveries.push (← `(($embedding).recover ($saved).program $inner))
      else
        signatures := signatures.push #[← `(componentEffects $saved), ← `(componentProps $saved),
          ← `(componentState $saved), ← `(componentMsg $saved), ← `(componentOutput $saved)]
        values := values.push (← `({ $saved with view := fun props state => Web.Runtime.TreeView.html (($saved).view props state) }))
        recoveries := recoveries.push (← `(fun _ _ _ => none))
    else
      let mut entries : List (String × TSyntax `term) := []
      for entry in inlineFields do
        let `(componentField| $fieldName:ident := $value) := entry | Macro.throwUnsupported
        let key := fieldName.getId.toString
        if key == "viewType" then Macro.throwErrorAt fieldName "The family supplies its component view type"
        if entries.any (·.1 == key) then Macro.throwErrorAt fieldName s!"Duplicate component field '{key}'"
        entries := (key, value) :: entries
      let mut signature := #[]
      for label in ["effects", "props", "state", "messages", "outputs"] do
        let some (_, value) := entries.find? (·.1 == label)
          | Macro.throwErrorAt key s!"Missing component field '{label}'"
        let symbol := mkIdentFrom key (Name.mkSimple (saved.getId.toString ++ "__signature_" ++ label))
        commands := commands.push (← `(abbrev $symbol := $value))
        signature := signature.push (← `($symbol))
      signatures := signatures.push signature
      let viewType ← `(componentField| viewType := Web.Runtime.TreeView $family $pattern)
      let definitionFields := inlineFields.push viewType
      definitions := definitions.push (← `(component! $saved where $definitionFields:componentField*))
      let component := mkIdentFrom key (saved.getId ++ `component)
      values := values.push (← `($component))
      recoveries := recoveries.push (← `(fun _ _ _ => none))
  commands := commands.push (← `(inductive $kind where $constructors:ctor* deriving DecidableEq))
  commands := commands.push (← `(def $kindName : $kind → String
    $[| $patterns => $labels]*))
  commands := commands.push (← `(abbrev $effects : Web.EffectSig := $(signatures[0]![0]!)))
  let props := signatures.map (·[1]!)
  let states := signatures.map (·[2]!)
  let messages := signatures.map (·[3]!)
  let outputs := signatures.map (·[4]!)
  let unfoldName ← `(Lean.Parser.Tactic.simpLemma| $kindName:ident)
  commands := commands.push (← `(abbrev $family : Web.Runtime.TreeFamily :=
    Web.Runtime.TreeFamily.simple $kind $kindName
      (by
        intro a b equal
        cases a <;> cases b <;> try (solve | simp_all [$unfoldName])
        all_goals
          have chars := congrArg String.toList equal
          clear equal
          simp_all [$unfoldName, String.toList_append])
      (fun $[| $patterns => $props]*)
      (fun $[| $patterns => $states]*)
      (fun $[| $patterns => $messages]*)
      (fun $[| $patterns => $outputs]*)))
  commands := commands ++ embeddings
  commands := commands.push (← `(def $child {parent : $kind} (slot key : String)
    (kind : $kind) (props : ($family).Props kind) (output : ($family).Output kind → ($family).Msg parent) :
      Web.Runtime.TreeView $family parent := .child {
        slot := slot, key := key, kind := kind, allowed := trivial, props := props, output := output
      }))
  commands := commands ++ definitions
  commands := commands.push (← `(def $program : Web.Runtime.TreeProgram $family $effects where
    component $[| $patterns => $values]*
    recover $[| $patterns => $recoveries]*))
  pure (mkNullNode commands)

macro_rules
  | `(component_family! $name:ident where $fields:familyField*) => elaborateFamily name fields

end Web.Syntax
