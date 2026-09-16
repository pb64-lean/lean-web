import Runtime.TreeTypes
import Std.Data.TreeMap.Basic

namespace Web.Runtime

attribute [local instance] lexOrd

def InstanceRef.formOwner (owner : InstanceRef) : String :=
  toString owner.session ++ ":" ++ toString owner.generation

private structure ControlHandler (family : TreeFamily) where
  owner : InstanceRef
  identity : String
  handle : Forms.Input → Option (TreeDelivery family)

private def htmlControls (kind : family.Kind) (owner : InstanceRef)
    (view : Html (family.Msg kind)) : List (ControlHandler family) :=
  match view with
  | .control binding content =>
      ⟨owner, binding.identity, fun input =>
        (binding.handle input).map fun message => ⟨kind, owner, message⟩⟩ ::
        htmlControls kind owner content
  | .element _ _ _ _ children | .fragment children =>
      children.flatMap (htmlControls kind owner)
  | .conditional _ condition left right => htmlControls kind owner (if condition then left else right)
  | .keyed _ children => children.flatMap fun child => htmlControls kind owner child.2
  | .component _ content | .located _ content | .form _ content => htmlControls kind owner content
  | .text _ | .foreign _ _ | .raw _ => []
termination_by sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | split <;> decreasing_tactic
    | simp_wf
      have h := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

private def viewControls (owner : InstanceRef) : TreeView family kind → List (ControlHandler family)
  | .html content => htmlControls kind owner content
  | .child _ => []
  | .located _ content => viewControls owner content
  | .keyed _ children => children.flatMap fun child => viewControls owner child.2
  | .fragment children | .element _ _ _ _ children | .form _ _ children =>
      children.flatMap (viewControls owner)
termination_by view => sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

private def nodeControls : TreeNode family → List (ControlHandler family)
  | .node _ owner _ presentation children _ _ =>
      viewControls owner presentation ++ children.flatMap nodeControls
termination_by node => sizeOf node

private def controlIndex (handlers : List (ControlHandler family)) :
    Std.TreeMap (String × String) (Option (ControlHandler family)) :=
  handlers.foldl (init := {}) fun index handler =>
    let key := (handler.owner.formOwner, handler.identity)
    index.insert key (if index.contains key then none else some handler)

private def formDeliveries (owner : InstanceRef)
    (handlers : Std.TreeMap (String × String) (Option (ControlHandler family)))
    (input : Forms.FormInput) : Except String (List (TreeDelivery family)) := do
  let mut deliveries := []
  let mut seen : Std.TreeMap (String × String) Unit := {}
  for control in input.controls do
    let some ownerKey := control.owner | throw "A tree form control requires its owner"
    let identity := (ownerKey, control.identity)
    if seen.contains identity then throw "A tree form contains a duplicate control"
    seen := seen.insert identity ()
    match handlers[identity]? with
    | some (some handler) =>
        if handler.owner != owner then
          if let some delivery := handler.handle (.observe control.observation) then
            deliveries := delivery :: deliveries
    | none => throw "A tree form control is outside its rendered component subtree"
    | some none => throw "A component contains ambiguous form control identities"
  return deliveries.reverse

def TreeView.resolve (owner : InstanceRef) (view : TreeView family kind)
    (children : List (TreeNode family)) :
    Except TreeError (Html (TreeMessage family) × List (TreeNode family)) :=
  match view with
  | .html content => .ok (content.map (fun message => ⟨kind, owner, message, .ok []⟩), children)
  | .child placement =>
    match children with
    | [] => .error .childShape
    | childNode :: rest =>
      let identity := placement.identity
      .ok (.component ⟨identity.slot, identity.componentType, identity.key⟩ childNode.rendered, rest)
  | .fragment views => do
    let (resolved, rest) ← views.foldlM (init := ([], children)) fun (resolved, pending) view => do
      let (content, pending) ← view.resolve owner pending
      pure (content :: resolved, pending)
    pure (.fragment resolved.reverse, rest)
  | .located source content => do
    let (resolved, rest) ← content.resolve owner children
    pure (.located source resolved, rest)
  | .keyed identity views => do
    let (resolved, rest) ← views.foldlM (init := ([], children)) fun (resolved, pending) child => do
      let (content, pending) ← child.2.resolve owner pending
      pure ((child.1, content) :: resolved, pending)
    pure (.keyed identity resolved.reverse, rest)
  | .element name attributes properties events views => do
    let (resolved, rest) ← views.foldlM (init := ([], children)) fun (resolved, pending) view => do
      let (content, pending) ← view.resolve owner pending
      pure (content :: resolved, pending)
    pure (.element name attributes properties
      (events.map (fun event => event.map fun message => ⟨kind, owner, message, .ok []⟩)) resolved.reverse, rest)
  | .form binding attributes views => do
    let (resolved, rest) ← views.foldlM (init := ([], children)) fun (resolved, pending) view => do
      let (content, pending) ← view.resolve owner pending
      pure (content :: resolved, pending)
    let childCount := views.foldl (fun count view => count + view.placements.length) 0
    let handlers := controlIndex (views.flatMap (viewControls owner) ++
      (children.take childCount).flatMap nodeControls)
    let form : Html.FormBinding (TreeMessage family) := {
      identity := binding.identity
      mode := binding.mode
      descendants := true
      handle := fun input => some {
        kind, target := owner, value := binding.handle (input.mapControls fun control =>
          if control.owner == some owner.formOwner then { control with owner := none } else control)
        before := formDeliveries owner handlers input
      }
    }
    pure (.form form (.element ⟨.html, "form"⟩ attributes [] [] resolved.reverse), rest)
termination_by sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases child
      simp_all only [Prod.mk.sizeOf_spec]
      omega

private def TreeView.validationHtml : TreeView family kind → Html Unit
  | .html content => content.map fun _ => ()
  | .child _ => .text ""
  | .fragment children => .fragment (children.map TreeView.validationHtml)
  | .located source content => .located source content.validationHtml
  | .keyed identity children => .keyed identity (children.map fun entry => (entry.1, entry.2.validationHtml))
  | .element name attributes properties events children =>
      .element name attributes properties (events.map (fun event => event.map fun _ => ()))
        (children.map TreeView.validationHtml)
  | .form binding attributes children =>
      .form { identity := binding.identity, mode := binding.mode, handle := fun _ => none }
        (.element ⟨.html, "form"⟩ attributes [] [] (children.map TreeView.validationHtml))
termination_by view => sizeOf view
decreasing_by
  all_goals
    first
    | decreasing_tactic
    | simp_wf
      have bound := List.sizeOf_lt_of_mem (by assumption)
      cases entry
      simp_all only [Prod.mk.sizeOf_spec]
      omega

def TreeView.render (owner : InstanceRef) (view : TreeView family kind)
    (children : List (TreeNode family)) : Except TreeError (Html (TreeMessage family)) := do
  let (rendered, rest) ← view.resolve owner children
  unless rest.isEmpty do throw .childShape
  let errors := view.validationHtml.validate
  unless errors.isEmpty do throw (.invalidHtml owner errors)
  pure rendered

def TreeView.validatePlacements (owner : InstanceRef)
    (placements : List (ChildPlacement family kind)) : Except TreeError Unit :=
  let (_, duplicate) := placements.foldr (init := (({} : Std.TreeMap (String × String) Unit), none))
    fun placement (seen, duplicate) =>
      let identity := placement.identity
      let key := (identity.slot, identity.key)
      (seen.insert key (), if seen.contains key then some key else duplicate)
  match duplicate with
  | none => .ok ()
  | some (slot, key) => .error (.duplicateChild owner slot key)

end Web.Runtime
