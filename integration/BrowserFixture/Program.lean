import Core.Transition
import Html.Model

namespace Web.Integration.BrowserFixture

inductive Operation where
  | search (query : String)
  deriving DecidableEq

def effects : EffectSig := ⟨Operation, fun _ => String, fun _ => String⟩

structure Row where
  key : Nat
  draft : String

structure Model where
  count : Nat := 0
  rows : List Row := [⟨1, "first"⟩, ⟨2, "second"⟩, ⟨3, "third"⟩]
  nextKey : Nat := 4
  query : String := ""
  result : String := ""

inductive Msg where
  | increment
  | decrement
  | reverseRows
  | edit (key : Nat) (draft : String)
  | remove (key : Nat)
  | addRow
  | search (query : String)
  | found (value : String)
  | failed (error : String)

def update (limit : Nat) (state : Model) (message : Msg) : Step effects Model Msg Empty :=
  match message with
  | .increment => .stay { state with count := min limit (state.count + 1) }
  | .decrement => .stay { state with count := state.count - 1 }
  | .reverseRows => .stay { state with rows := state.rows.reverse }
  | .edit key draft => .stay { state with rows := state.rows.map fun row =>
      if row.key == key then { row with draft } else row }
  | .remove key => .stay { state with rows := state.rows.filter (·.key != key) }
  | .addRow => .stay { state with rows := state.rows ++ [⟨state.nextKey, ""⟩], nextKey := state.nextKey + 1 }
  | .search query =>
    ⟨{ state with query, result := "waiting" },
      .single (.start ⟨"search"⟩ (TaskStart.ofTask (Task.perform (effects := effects) (Operation.search query)) Msg.found Msg.failed)), []⟩
  | .found result => .stay { state with result }
  | .failed error => .stay { state with result := "error: " ++ error }

def receive (_oldLimit limit : Nat) (state : Model) : Step effects Model Msg Empty :=
  .stay { state with count := min limit state.count }

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def button (identity label : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [attr "id" identity, attr "type" "button"] []
    [{ eventType := .click, handle := fun _ => some message }] [.text label]

def rowView (row : Row) : Html Msg :=
  .element ⟨.html, "li"⟩ [attr "data-key" (toString row.key)] [] [] [
    .element ⟨.html, "label"⟩ [attr "for" s!"row-{row.key}"] [] [] [.text s!"Row {row.key}"],
    .element ⟨.html, "input"⟩ [attr "id" s!"row-{row.key}", attr "autocomplete" "off"] [.value row.draft]
      [{ eventType := .input, handle := fun event => some (.edit row.key event.value) }] [],
    button s!"remove-{row.key}" "Remove" (.remove row.key)]

def view (limit : Nat) (state : Model) : Html Msg :=
  .element ⟨.html, "main"⟩ [] [] [] [
    .element ⟨.html, "h1"⟩ [] [] [] [.text "Lean browser example"],
    .element ⟨.html, "output"⟩ [attr "id" "count", attr "aria-live" "polite"] [] [] [.text (toString state.count)],
    .element ⟨.html, "p"⟩ [attr "id" "limit"] [] [] [.text s!"Limit {limit}"],
    button "increment" "Increment" .increment,
    button "decrement" "Decrement" .decrement,
    button "reverse" "Reverse rows" .reverseRows,
    button "add" "Add row" .addRow,
    .element ⟨.html, "ul"⟩ [attr "id" "rows"] [] [] [
      .keyed "editable-rows" (state.rows.map fun row => (toString row.key, rowView row))],
    .element ⟨.html, "label"⟩ [attr "for" "search"] [] [] [.text "Search"],
    .element ⟨.html, "input"⟩ [attr "id" "search"] [.value state.query]
      [{ eventType := .input, handle := fun event => some (.search event.value) }] [],
    .element ⟨.html, "output"⟩ [attr "id" "result", attr "aria-live" "polite"] [] [] [.text state.result]]

def component : Component effects Nat Model Msg Empty (Html Msg) where
  init _ := {}
  receive := receive
  update := update
  view := view

def appInit (limit : Nat) := component.initialState limit
def appView (state : ComponentState Nat Model) := component.view state.props state.state
def appActivate (state : ComponentState Nat Model) := component.activate state.props state.state
def appUpdate (state : ComponentState Nat Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Nat Model) (limit : Nat) := component.transition state (.props limit)
def operationName (_operation : Operation) : String := "search"
def operationQuery : Operation → String | .search query => query
def operationOutcome (_operation : Operation) (ok : Bool) (value : String) : Except String String :=
  if ok then .ok value else .error value

theorem update_bounded (limit : Nat) (state : Model) (message : Msg) (bounded : state.count ≤ limit) :
    (update limit state message).state.count ≤ limit := by
  cases message <;> simp [update, Step.stay] <;> omega

theorem receive_bounded (oldLimit limit : Nat) (state : Model) :
    (receive oldLimit limit state).state.count ≤ limit := by
  simp [receive, Step.stay]
  omega

end Web.Integration.BrowserFixture
