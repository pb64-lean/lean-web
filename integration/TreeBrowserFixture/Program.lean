import Browser.Browser

namespace Web.Integration.TreeBrowserFixture

open Runtime

inductive Kind where
  | app
  | editor
  deriving DecidableEq

def Kind.name : Kind → String
  | .app => "App"
  | .editor => "Editor"

structure Props where
  rootId : String
  limit : Nat

structure EditorProps where
  rootId : String
  key : String
  limit : Nat

structure AppState where
  keys : List String := ["a", "b"]
  saved : String := ""

structure EditorState where
  draft : String := ""
  result : String := ""
  widget : String := ""
  receives : Nat := 0

inductive AppMsg where
  | reverse
  | toggleA
  | saved (key value : String)

inductive EditorMsg where
  | edit (value : String)
  | found (value : String)
  | failed (value : String)
  | save
  | widget (value : String)

inductive Operation where
  | search (key query : String)

abbrev effects : EffectSig := ⟨Operation, fun _ => String, fun _ => String⟩

def slotName : (kind : Kind) → (match kind with | .app => Unit | .editor => Empty) → String
  | .app, _ => "editors"
  | .editor, slot => nomatch slot

abbrev family : TreeFamily where
  Kind := Kind
  kindEq := inferInstance
  kindName := Kind.name
  kindName_injective := by
    intro left right equal
    cases left <;> cases right <;> simp_all [Kind.name]
  Props
    | .app => Props
    | .editor => EditorProps
  State
    | .app => AppState
    | .editor => EditorState
  Msg
    | .app => AppMsg
    | .editor => EditorMsg
  Output _ := String
  Slot kind := match kind with | .app => Unit | .editor => Empty
  slotName := slotName
  slotName_injective := by
    intro kind
    cases kind <;> intro left right _
    · exact Subsingleton.elim _ _
    · exact Empty.elim left
  childAllowed
    | .app, _, .editor => True
    | .app, _, .app => False
    | .editor, slot, _ => nomatch slot
  Key := fun _ _ => String
  keyName := fun _ _ key => key
  keyName_injective := fun _ _ _ _ equal => equal

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def button (identity label : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [attr "id" identity, attr "type" "button"] []
    [⟨.click, {}, fun _ => some message⟩] [.text label]

def app : Component effects Props AppState AppMsg String (TreeView family .app) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := match message with
    | .reverse => .stay { state with keys := state.keys.reverse }
    | .toggleA =>
      let keys := if state.keys.contains "a" then state.keys.filter (· != "a") else state.keys ++ ["a"]
      .stay { state with keys }
    | .saved key value =>
      let saved := key ++ ":" ++ value
      ⟨{ state with saved }, .empty, [saved]⟩
  view props state := .element ⟨.html, "main"⟩ [] [] [] [
    .html (button (props.rootId ++ "-reverse") "Reverse" .reverse),
    .html (button (props.rootId ++ "-toggle") "Toggle A" .toggleA),
    .html (.element ⟨.html, "output"⟩ [attr "id" (props.rootId ++ "-limit")] [] [] [.text (toString props.limit)]),
    .element ⟨.html, "div"⟩ [attr "id" (props.rootId ++ "-rows")] [] []
      (state.keys.map fun key => .child ⟨(), key, .editor, trivial,
        ⟨props.rootId, key, props.limit⟩, AppMsg.saved key⟩),
    .html (.element ⟨.html, "output"⟩ [attr "id" (props.rootId ++ "-saved")] [] [] [.text state.saved])]

def editor : Component effects EditorProps EditorState EditorMsg String (TreeView family .editor) where
  init _ := {}
  receive _ _ state := .stay { state with receives := state.receives + 1 }
  update props state message := match message with
    | .edit draft =>
      ⟨{ state with draft, result := "waiting" },
        .single (.start ⟨"search"⟩ (TaskStart.ofTask
          (Task.perform (effects := effects) (.search props.key draft)) EditorMsg.found EditorMsg.failed)), []⟩
    | .found result => .stay { state with result }
    | .failed error => .stay { state with result := "error:" ++ error }
    | .save => ⟨state, .empty, [state.draft]⟩
    | .widget value => .stay { state with widget := value }
  view props state :=
    let identity := fun name => props.rootId ++ "-" ++ name ++ "-" ++ props.key
    .html (.element ⟨.html, "section"⟩ [attr "data-key" props.key] [] [] [
      .element ⟨.html, "input"⟩ [attr "id" (identity "draft"), attr "aria-label" ("Draft " ++ props.key)]
        [.value state.draft] [⟨.input, {}, fun input => some (.edit input.value)⟩] [],
      button (identity "save") "Save" .save,
      .element ⟨.html, "output"⟩ [attr "id" (identity "result")] [] [] [.text state.result],
      .element ⟨.html, "output"⟩ [attr "id" (identity "receives")] [] [] [.text (toString state.receives)],
      .element ⟨.html, "output"⟩ [attr "id" (identity "widget-value")] [] [] [.text state.widget],
      .foreign ⟨"widget", "widget", ⟨.html, "aside"⟩,
        [attr "id" (identity "widget"), attr "data-key" props.key], []⟩])

def program : TreeProgram family effects where
  component
    | .app => app
    | .editor => editor

def makeProps (rootId : String) (limit : Nat) : Props := ⟨rootId, limit⟩

def appTreeMount (session : Nat) (props : Props) := prepareTreeMount program 64 session .app props

def appTreeInput (state : TreePrepared family effects) (input : TreeInput family) :=
  prepareTreeInput program 64 state.owners state.tree input

def appTreeProps (state : TreePrepared family effects) (props : Props) :=
  appTreeInput state ⟨.app, state.tree.reference, .props props, none⟩

def widgetMessage (reference : InstanceRef) (value : String) : TreeMessage family :=
  ⟨.editor, reference, .widget value⟩

def outputValues (output : Browser.ExternalOutput family) : Array String :=
  match output with
  | ⟨.app, value⟩ => #[value]
  | ⟨.editor, _⟩ => #[]

def operationKey : Operation → String
  | .search key _ => key

def operationQuery : Operation → String
  | .search _ query => query

end Web.Integration.TreeBrowserFixture
