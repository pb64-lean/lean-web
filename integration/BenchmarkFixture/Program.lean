import Browser.IR
import Core.Transition
import IR.Selector
import IR.Keyed
import IR.Transition
import Policy.Policy

namespace Web.Integration.BenchmarkFixture

abbrev effects := Policy.Timer.effects


inductive Msg where
  | increment
  | edit (index : Nat) (value : String)
  | search (value : String)
  | debounced (event : Policy.DebounceEvent String)
  | widget (value : String)

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def element (tag : String) (attributes : List Html.Attribute) (properties : List Html.Property)
    (events : List (Html.EventBinding Msg)) (children : List (IR.View Msg)) : IR.View Msg :=
  .element ⟨.html, tag⟩ attributes properties events children

def output (identity value : String) : IR.View Msg := element "output" [attr "id" identity] [] [] [.text value]

def row (index : Nat) (value : String) : String × IR.View Msg :=
  let identity := "row-" ++ toString index
  (toString index, element "li" [attr "data-row" (toString index)] [] [] [
    element "label" [attr "for" identity] [] [] [.text ("Row " ++ toString index)],
    element "input" [attr "id" identity, attr "autocomplete" "off"] [.value value]
      [{ eventType := .input, handle := fun event => some (.edit index event.value) }] []])

def rowTree (_key : String) (selected : Nat × String) : Html.Tree Msg :=
  (row selected.1 selected.2).2.interpret

def rowValues (values : Array String) : List (String × (Nat × String)) :=
  values.toList.zipIdx.map fun (value, index) => (toString index, (index, value))

structure State where
  mode : String
  count : Nat := 0
  rows : Array String := #[]
  rowCache : IR.KeyedCache rowTree := .initialize rowTree "rows" []
  query : String := ""
  result : String := ""
  widget : String := ""
  debounce : Policy.Debounce effects String := { config := ⟨⟨"search"⟩, 100, .cancel⟩ }


def listTree (rows : Html.Tree Msg) (changed : String) : Html.Tree Msg :=
  .element ⟨.html, "section"⟩ [attr "data-mode" "list"] [] [] [
    .element ⟨.html, "ul"⟩ [attr "id" "rows"] [] [] [rows],
    .element ⟨.html, "output"⟩ [attr "id" "changed"] [] [] [.text changed]]

def listPatch {before after : Html.Tree Msg} (patch : IR.Patch Msg before after)
    (oldChanged changed : String) : IR.Patch Msg (listTree before oldChanged) (listTree after changed) :=
  .element .keep .keep .keep (.cons
    (.element .keep .keep .keep (.cons patch .nil))
    (.cons (.element .keep .keep .keep (.cons (.text changed) .nil)) .nil))

abbrev Selected := String × Nat × List String × String × String × String

def render (selected : Selected) : IR.View Msg :=
  let (mode, count, rows, query, result, widget) := selected
  let content := if mode == "list" then
      [element "ul" [attr "id" "rows"] [] [] [.keyed "rows" (rows.zipIdx.map fun (value, index) => row index value)],
        output "changed" (rows[0]?.getD "")]
    else if mode == "search" then
      [element "label" [attr "for" "search"] [] [] [.text "Search"],
        element "input" [attr "id" "search"] [.value query]
          [{ eventType := .input, handle := fun event => some (.search event.value) }] [],
        output "result" result]
    else if mode == "widget" then
      [.foreign {identity := "editor", adapter := "editor", host := ⟨.html, "section"⟩, attributes := [attr "data-value" widget]},
        output "widget-value" widget]
    else [element "button" [attr "id" "increment", attr "type" "button"] []
        [{ eventType := .click, handle := fun _ => some .increment }] [.text "Increment"],
      output "count" (toString count)]
  element "section" [attr "data-mode" mode] [] [] content

def selected : IR.SelectedView State Msg Selected :=
  IR.SelectedView.ofProjection
    (fun state => (state.mode, state.count, state.rows.toList, state.query, state.result, state.widget)) render

def change (state : State)
    (result : Except Policy.Error (Policy.Change effects (Policy.Debounce effects String) (Policy.DebounceEvent String))) :
    Step effects State Msg Empty :=
  match result with
  | .error _ => .stay { state with result := "policy-error" }
  | .ok changed => ⟨{ state with debounce := changed.state }, changed.plan.map Msg.debounced, []⟩

def appInit (mode : String) : State :=
  let rows := if mode == "list" then (List.range 1000).toArray.map (fun index => "value-" ++ toString index) else #[]
  { mode, rows, rowCache := .initialize rowTree "rows" (rowValues rows) }

def appActivate (_state : State) : Plan effects Msg := .empty
def appReceive (state : State) (_mode : String) : Step effects State Msg Empty := .stay state

def appUpdate (state : State) : Msg → Step effects State Msg Empty
  | .increment => .stay { state with count := state.count + 1 }
  | .edit index value =>
    let rows := state.rows.setIfInBounds index value
    .stay { state with rows, rowCache := (state.rowCache.refresh (rowValues rows)).next }
  | .widget value => .stay { state with widget := value }
  | .search value => change { state with query := value } (state.debounce.submit Policy.Timer.sleep {task := .pure value})
  | .debounced event =>
    let next := match event with
      | .completed _ value => { state with result := "Found " ++ value }
      | _ => state
    change next (state.debounce.accept event)

def appViewIR (state : State) : IR.View Msg :=
  if state.mode == "list" then .dynamic (Browser.treeHtml (listTree state.rowCache.tree (state.rows[0]?.getD "")))
  else (selected.initialize state).view

def appPatch (before after : State) : IR.SomePatch Msg :=
  if before.mode == "list" && after.mode == "list" then
    let changed := before.rowCache.refresh (rowValues after.rows)
    (listPatch changed.patch (before.rows[0]?.getD "") (after.rows[0]?.getD "")).pack
  else (selected.refresh (selected.initialize before) after).patch.pack

def stateTree (state : State) : Html.Tree Msg :=
  if state.mode == "list" then listTree state.rowCache.tree (state.rows[0]?.getD "")
  else (selected.initialize state).view.interpret

def prepareStep (before : State) (step : Step effects State Msg Empty) : IR.PreparedStep effects State Msg Empty :=
  ({ step, patch := IR.diffFuel 256 (stateTree before) (stateTree step.state) } :
    IR.ViewStep effects State Msg Empty stateTree before).pack

def appTransition (state : State) (message : Msg) : IR.PreparedStep effects State Msg Empty :=
  match message with
  | .edit index value =>
    if same : state.mode = "list" then
      let rows := state.rows.setIfInBounds index value
      let changed := state.rowCache.refresh (rowValues rows)
      let next := { state with rows, rowCache := changed.next }
      let transition : IR.ViewStep effects State Msg Empty stateTree state := {
        step := .stay next
        patch := by
          simpa only [stateTree, next, same, beq_self_eq_true, ↓reduceIte, Step.stay]
            using listPatch changed.patch (state.rows[0]?.getD "") (rows[0]?.getD "") }
      transition.pack
    else prepareStep state (appUpdate state message)
  | _ => prepareStep state (appUpdate state message)

def appPropsTransition (state : State) (mode : String) : IR.PreparedStep effects State Msg Empty :=
  prepareStep state (appReceive state mode)
def widgetChanged (value : String) : Msg := .widget value
def edit (index : Nat) (value : String) : Msg := .edit index value
def operationMilliseconds : Policy.Timer.Operation → Nat | .sleep milliseconds => milliseconds
def operationUnit (_ : Policy.Timer.Operation) : Unit := ()
def mode (state : State) : String := state.mode
def rowValue (state : State) (index : Nat) : String := state.rows[index]?.getD ""

end Web.Integration.BenchmarkFixture
