import Core.Core
import Browser.IR
import IR.Selector
import IR.SelectorTheorems

namespace Web.Integration.OptimizedFixture

structure State where
  count : Nat := 0
  reversed : Bool := false
  noise : Nat := 0

inductive Msg where
  | add (amount : Nat)
  | reverse
  | noise
  | picked (label : String)

def element (tag : String) (attributes : List Html.Attribute) (properties : List Html.Property)
    (events : List (Html.EventBinding Msg)) (children : List (IR.View Msg)) : IR.View Msg :=
  .element ⟨.html, tag⟩ attributes properties events children

def ident (value : String) : Html.Attribute := .text ⟨none, "id"⟩ (some value)

def helper (label : String) : Html Msg :=
  .element ⟨.html, "output"⟩ [ident "helper"] [] [] [.text ("helper:" ++ label)]

def row (label : String) (index : Nat) : IR.View Msg :=
  element "li" [ident ("row-" ++ toString index)] [] [] [
    element "input" [ident ("input-" ++ toString index)] [.value ("draft-" ++ toString index)] [] [],
    element "button" [ident ("pick-" ++ toString index)] []
      [{ eventType := .click, handle := fun _ => some (.picked (label ++ ":" ++ toString index)) }]
      [.text (label ++ toString index)]]

def template : IR.StaticTemplate :=
  ⟨"fixture-heading", ⟨some ⟨.html, "section"⟩⟩,
    .element ⟨.html, "h2"⟩ [.text ⟨none, "class"⟩ (some "static-heading")] [] [.text "Static content"]⟩

def render (selected : String × Nat × Bool) : IR.View Msg :=
  let (label, count, reversed) := selected
  let order := List.range 30
  let order := if reversed then order.reverse else order
  element "section" [ident "optimized"] [] [] [
    .static template, .static template,
    element "button" [ident "add"] [.disabled (count ≥ 10)]
      [{ eventType := .click, handle := fun _ => some (.add 1) }] [.text "Add"],
    element "output" [ident "count"] [] [] [.text (toString count)],
    element "output" [ident "label"] [] [] [.text label],
    .dynamic (helper label),
    element "ul" [] [] [] [.keyed "rows" (order.map fun index => (toString index, row label index))]]

def component : Component EffectSig.empty String State Msg String (Html Msg) where
  init := fun _ => {}
  receive := fun _ _ state => Step.stay state
  update := fun _ state message => match message with
    | .add amount => Step.stay { state with count := state.count + amount }
    | .reverse => Step.stay { state with reversed := !state.reversed }
    | .noise => Step.stay { state with noise := state.noise + 1 }
    | .picked label => { state, outputs := [label] }
  view := fun props state => Browser.treeHtml (render (props, state.count, state.reversed)).interpret

def selected : IR.SelectedView (ComponentState String State) Msg (String × Nat × Bool) :=
  IR.SelectedView.ofProjection (fun state => (state.props, state.state.count, state.state.reversed)) render

def appInit (props : String) := component.initialState props
def appView (state : ComponentState String State) := component.view state.props state.state

def appActivate (state : ComponentState String State) := component.activate state.props state.state
def appUpdate (state : ComponentState String State) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState String State) (props : String) := component.transition state (.props props)
def appViewIR (state : ComponentState String State) := (selected.initialize state).view
def appPatch (before after : ComponentState String State) := (selected.refresh (selected.initialize before) after).patch.pack
def add (amount : Nat) : Msg := .add amount
def reverse : Msg := .reverse
def noise : Msg := .noise
def stateCount (state : ComponentState String State) := state.state.count
def stateNoise (state : ComponentState String State) := state.state.noise
def patchReuses (before after : ComponentState String State) := (selected.refresh (selected.initialize before) after).reused

def formView (label : String) (revision : Nat) : IR.View Msg :=
  .form { identity := "form", mode := .intercept, handle := fun _ => some (.picked ("form:" ++ label)) }
    (element "form" [ident "typed-form"] [] [] [
      .control {
        identity := "typed"
        state := {
          snapshot := { draft := .text label }
          editRevision := revision }
        handle := fun _ => some (.picked ("control:" ++ label)) }
        (element "input" [ident "typed-input"] [] [] [])])

def viewPatch (before after : IR.View Msg) := (IR.diff before after).pack

def inputView (type : String) : IR.View Msg :=
  .control {
    identity := "field"
    state := { snapshot := { draft := if type == "file" then .files [] else .text "draft" } }
    handle := fun _ => none }
    (element "input" [.text ⟨none, "type"⟩ (some type)] [] [] [])

def messageLabel : Msg → String
  | .picked label => label
  | _ => ""

def resultValues : List String :=
  let initial := appInit "A"
  let noisy := (appUpdate initial .noise).state
  let changed := (appUpdate noisy (.add 2)).state
  let updated := (appReceive changed "B").state
  [toString (patchReuses initial noisy), toString (patchReuses noisy changed),
   toString (stateCount updated), toString (stateNoise updated), updated.props,
   (IR.diff (.text "before" : IR.View Msg) (.text "after") 0).apply.textContent]

end Web.Integration.OptimizedFixture
