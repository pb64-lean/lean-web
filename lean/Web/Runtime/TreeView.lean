import Runtime.TreeTypes

namespace Web.Runtime

def TreeView.resolve (owner : InstanceRef) (view : TreeView family kind)
    (children : List (Html (TreeMessage family))) :
    Except TreeError (Html (TreeMessage family) × List (Html (TreeMessage family))) :=
  match view with
  | .html content => .ok (content.map (fun message => ⟨kind, owner, message⟩), children)
  | .child placement =>
    match children with
    | [] => .error .childShape
    | content :: rest =>
      let identity := placement.identity
      .ok (.component ⟨identity.slot, identity.componentType, identity.key⟩ content, rest)
  | .fragment views => do
    let (resolved, rest) ← views.foldlM (init := ([], children)) fun (resolved, pending) view => do
      let (content, pending) ← view.resolve owner pending
      pure (resolved ++ [content], pending)
    pure (.fragment resolved, rest)
  | .element name attributes properties events views => do
    let (resolved, rest) ← views.foldlM (init := ([], children)) fun (resolved, pending) view => do
      let (content, pending) ← view.resolve owner pending
      pure (resolved ++ [content], pending)
    pure (.element name attributes properties
      (events.map (fun event => event.map fun message => ⟨kind, owner, message⟩)) resolved, rest)
termination_by sizeOf view

def TreeView.render (owner : InstanceRef) (view : TreeView family kind)
    (children : List (TreeNode family)) : Except TreeError (Html (TreeMessage family)) := do
  let (rendered, rest) ← view.resolve owner (children.map TreeNode.rendered)
  unless rest.isEmpty do throw .childShape
  let errors := rendered.validate
  unless errors.isEmpty do throw (.invalidHtml owner errors)
  pure rendered

def TreeView.validatePlacements (owner : InstanceRef)
    (placements : List (ChildPlacement family kind)) : Except TreeError Unit :=
  match placements with
  | [] => .ok ()
  | placement :: rest =>
    let identity := placement.identity
    if rest.any (fun other =>
        other.identity.slot == identity.slot && other.identity.key == identity.key) then
      .error (.duplicateChild owner identity.slot identity.key)
    else validatePlacements owner rest

end Web.Runtime
