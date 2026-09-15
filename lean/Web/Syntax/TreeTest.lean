import Syntax.Tree
import Syntax.Html
import Runtime.Tree

open Web
open scoped Web.Syntax

namespace Web.Syntax.TreeTest

component! Counter where
  effects := EffectSig.empty
  props := Nat
  state := Nat
  messages := Unit
  outputs := Nat
  init := id
  activate := fun _ _ => .single (.start ⟨"mounted"⟩ { task := .pure () })
  receive := fun _ props _ => .stay props
  update := fun _ state _ => { state := state + 1, outputs := [state + 1] }
  view := fun _ state => Html.text (toString state)

private def editor : Component EffectSig.empty String String String Unit (Html String) where
  init := id
  receive _ props _ := .stay props
  update _ _ message := .stay message
  view _ state := .text state

component_family! Widgets where
  counter := Counter.component
  editor := editor

def nested := Widgets.program.withView .counter fun _ state => .fragment [
  .html (.text (toString state)),
  Widgets.child "editors" "first" .editor "Hello" (fun _ => ())
]

example : (Widgets.program.component .counter).init 3 = 3 := rfl
example : (Widgets.program.component .editor).init "Hello" = "Hello" := rfl
example : (nested.component .counter).activate 0 0 = Counter.activate 0 0 := rfl
example : (nested.component .counter).update 0 3 () = Counter.update 0 3 () := rfl
example : (nested.component .editor).view "" "value" = .html (.text "value") := rfl

private def copied := editor

component_family! Reused where
  first := copied
  second := copied
  third := Counter.component

example : Reused.family.kindName .first ≠ Reused.family.kindName .second := by decide
example : (Reused.program.component .third).init 42 = 42 := rfl

component_family! Unified where
  parent where
    effects := EffectSig.empty
    props := Unit
    state := Nat
    messages := Unit
    outputs := Empty
    init := fun _ => 0
    receive := fun _ _ state => .stay state
    update := fun _ state _ => .stay (state + 1)
    view := fun _ state => html! section {
      h1 { "Unified view" },
      {toString state},
      keyed "labels" { "before" => "Before", "after" => "After" },
      div [class := "children"] {
        {Runtime.TreeView.fragment (List.append
          (["first"].map fun key => Unified.child "editor" key .editor "Nested" (fun _ => ()))
          [html! p { "Footer" }])}
      }
    }
  editor := editor

/-- error: Duplicate component name -/
#guard_msgs in
component_family! Duplicate where
  editor := editor
  editor := editor

def run : IO Unit := do
  let placements := ((nested.component .counter).view 0 9).placements
  let [placement] := placements | throw (IO.userError "The nested view lost its child")
  let identity := placement.identity
  unless identity.slot == "editors" && identity.componentType == "editor" && identity.key == "first" do
    throw (IO.userError "The family child has the wrong identity")
  let .ok (runtime, _) := Runtime.TreeRuntime.mount Unified.program 16 1 32 .parent ()
    | throw (IO.userError "The unified component view failed to mount")
  unless runtime.tree.rendered.interpret.textContent == "Unified view0BeforeAfterNestedFooter" do
    throw (IO.userError "HTML notation must render typed child components and ordinary HTML together")

end Web.Syntax.TreeTest

def main : IO Unit := Web.Syntax.TreeTest.run
