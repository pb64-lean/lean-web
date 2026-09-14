import Workspace.App
import Browser.Application.Model
import Wasm.Http

namespace Web.Examples.Workspace

private def twoDigits (value : Nat) : String :=
  (if value < 10 then "0" else "") ++ toString value

private def routePath (target : String) : String :=
  (target.splitOn "?").head?.getD target

def environmentProps (environment : Browser.Application.Environment) : Props :=
  ⟨routePath environment.path,
    toString environment.year ++ "-" ++ twoDigits environment.month ++ "-" ++ twoDigits environment.day⟩

def presentation (model : Model) : Browser.Application.Presentation := {
  title := pageTitle model.path ++ " · Harbor"
  dialogs := (if model.editor.isSome then #[{
    key := "editor", selector := "[data-dialog=editor]", initialFocus := "#task-title", fallbackFocus := "h1" }] else #[]) ++
    (if model.deleteCandidate.isSome then #[{
      key := "delete", selector := "[data-dialog=delete]", fallbackFocus := "h1" }] else #[]) }

def keyboardRules (model : Model) : Array (Browser.Application.KeyboardRule Msg) :=
  if model.editor.isSome || model.deleteCandidate.isSome then
    #[{
      pattern := { keys := #["Escape"], composing := some false, repeated := some false }
      result := {
        preventDefault := true
        stopPropagation := true
        commands := #[.send (if model.deleteCandidate.isSome then .cancelDelete else .cancelEditor)]
      }
    }]
  else
    let searchable (control metaKey : Bool) : Browser.Application.KeyboardRule Msg := {
      pattern := {
        keys := #["k", "K"]
        control := some control
        metaKey := some metaKey
        composing := some false
        repeated := some false
      }
      result := { preventDefault := true, commands := #[.focus "#global-search"] }
    }
    let plain (keys : Array String) (commands : Array (Browser.Application.Command Msg)) :
        Browser.Application.KeyboardRule Msg := {
      pattern := {
        keys
        control := some false
        metaKey := some false
        alt := some false
        editing := some false
        composing := some false
        repeated := some false
      }
      result := { preventDefault := true, commands }
    }
    #[searchable true false, searchable false true,
      plain #["/"] #[.focus "#global-search"], plain #["n", "N"] #[.send .newTask]]

def keyboard (model : Model) (event : Browser.Application.Keyboard) : Browser.Application.KeyboardResult Msg :=
  (Browser.Application.applyKeyboardRules (keyboardRules model) event).getD {}

def application : Browser.Application.Description Props (ComponentState Props Model) Msg String where
  host := "#app"
  props := environmentProps
  route := routePolicy.accepts
  routeFocus := "h1"
  preferenceKeys := #["harbor.layout"]
  restorePreference key value :=
    if key == "harbor.layout" && value == some "board" then #[.setLayout "board"] else #[]
  presentation current := presentation current.state
  keyboardRules current := keyboardRules current.state
  output _ value :=
    if value.startsWith "route:" then #[.navigate (String.ofList (value.toList.drop 6))]
    else if value.startsWith "layout:" then #[.store "harbor.layout" (String.ofList (value.toList.drop 7))]
    else #[]
  modalBackground := ".sidebar,.workspace-main"
  modalBodyClass := "dialog-open"
  httpProviders := #["Web.Http.provider"]

def settings : Web.Wasm.Application.Settings effects Props Model Msg String where
  component := component
  interpreter := Web.Wasm.Http.interpreter
  application := application
  routes := routePolicy

end Web.Examples.Workspace
