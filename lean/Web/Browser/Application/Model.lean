import Route.Policy

namespace Web.Browser.Application

structure Environment where
  path : String
  year : Nat
  month : Nat
  day : Nat

structure Keyboard where
  key : String
  control : Bool
  metaKey : Bool
  alt : Bool
  shift : Bool
  editing : Bool
  composing : Bool
  repeated : Bool

inductive Command (Msg : Type) where
  | send (message : Msg)
  | focus (selector : String)
  | navigate (path : String)
  | store (key value : String)

structure KeyboardResult (Msg : Type) where
  preventDefault : Bool := false
  stopPropagation : Bool := false
  commands : Array (Command Msg) := #[]

/-- Exact key names plus optional boolean constraints; `none` accepts either boolean value. -/
structure KeyboardPattern where
  keys : Array String
  control : Option Bool := none
  metaKey : Option Bool := none
  alt : Option Bool := none
  shift : Option Bool := none
  editing : Option Bool := none
  composing : Option Bool := none
  repeated : Option Bool := none

/-- The first matching rule supplies both immediate browser policy and the later Lean commands. -/
structure KeyboardRule (Msg : Type) where
  pattern : KeyboardPattern
  result : KeyboardResult Msg

private def matchesOption (expected : Option Bool) (actual : Bool) : Bool :=
  expected.map (· == actual) |>.getD true

def KeyboardPattern.matches (pattern : KeyboardPattern) (value : Keyboard) : Bool :=
  pattern.keys.contains value.key &&
    matchesOption pattern.control value.control &&
    matchesOption pattern.metaKey value.metaKey &&
    matchesOption pattern.alt value.alt &&
    matchesOption pattern.shift value.shift &&
    matchesOption pattern.editing value.editing &&
    matchesOption pattern.composing value.composing &&
    matchesOption pattern.repeated value.repeated

def applyKeyboardRules (rules : Array (KeyboardRule Msg)) (value : Keyboard) :
    Option (KeyboardResult Msg) :=
  (rules.find? fun rule => rule.pattern.matches value).map KeyboardRule.result

structure Dialog where
  key : String
  selector : String
  /-- A selector within the dialog; empty selects its first focusable element. -/
  initialFocus : String := ""
  fallbackFocus : String := ""

structure Presentation where
  title : String
  dialogs : Array Dialog := #[]

structure Description (Props State Msg Output : Type) where
  host : String
  props : Environment → Props
  routes : Route.Policy := .any
  routeFocus : String := ""
  preferenceKeys : Array String := #[]
  restorePreference : String → Option String → Array Msg := fun _ _ => #[]
  presentation : State → Presentation
  /--
  Keyboard handling is declarative so every host can apply cancellation while the native event is
  active, before commands enter an asynchronous Lean queue.
  -/
  keyboardRules : State → Array (KeyboardRule Msg) := fun _ => #[]
  output : State → Output → Array (Command Msg) := fun _ _ => #[]
  modalBackground : String := ""
  modalBodyClass : String := ""
  httpProviders : Array String := #[]

def environment (path : String) (year month day : Nat) : Environment := ⟨path, year, month, day⟩
def keyboard (key : String) (control metaKey alt shift editing composing repeated : Bool) : Keyboard :=
  ⟨key, control, metaKey, alt, shift, editing, composing, repeated⟩

def host (app : Description Props State Msg Output) : String := app.host
def props (app : Description Props State Msg Output) (value : Environment) : Props := app.props value
def route (app : Description Props State Msg Output) (value : String) : Bool := app.routes.accepts value
def routeFocus (app : Description Props State Msg Output) : String := app.routeFocus
def preferenceKeys (app : Description Props State Msg Output) : Array String := app.preferenceKeys
def restorePreference (app : Description Props State Msg Output) (key : String) (values : Array String) : Array Msg :=
  app.restorePreference key values[0]?
def presentation (app : Description Props State Msg Output) (state : State) : Presentation := app.presentation state
def onKeyboard (app : Description Props State Msg Output) (state : State) (value : Keyboard) : KeyboardResult Msg :=
  (applyKeyboardRules (app.keyboardRules state) value).getD {}
def output (app : Description Props State Msg Output) (state : State) (value : Output) : Array (Command Msg) :=
  app.output state value
def modalBackground (app : Description Props State Msg Output) : String := app.modalBackground
def modalBodyClass (app : Description Props State Msg Output) : String := app.modalBodyClass
def httpProviders (app : Description Props State Msg Output) : Array String := app.httpProviders
def title (value : Presentation) : String := value.title
def dialogs (value : Presentation) : Array Dialog := value.dialogs
def dialogKey (value : Dialog) : String := value.key
def dialogSelector (value : Dialog) : String := value.selector
def dialogInitialFocus (value : Dialog) : String := value.initialFocus
def dialogFallbackFocus (value : Dialog) : String := value.fallbackFocus
def preventDefault (value : KeyboardResult Msg) : Bool := value.preventDefault
def stopPropagation (value : KeyboardResult Msg) : Bool := value.stopPropagation
def commands (value : KeyboardResult Msg) : Array (Command Msg) := value.commands
def commandKind : Command Msg → String
  | .send _ => "send" | .focus _ => "focus" | .navigate _ => "navigate" | .store .. => "store"
def commandMessages : Command Msg → Array Msg
  | .send value => #[value] | _ => #[]
def commandFirst : Command Msg → String
  | .focus value | .navigate value | .store value _ => value | _ => ""
def commandSecond : Command Msg → String
  | .store _ value => value | _ => ""

end Web.Browser.Application
