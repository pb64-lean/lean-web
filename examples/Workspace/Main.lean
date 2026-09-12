import Workspace.App
import Browser.Application.Model

namespace Web.Examples.Workspace

private def twoDigits (value : Nat) : String :=
  (if value < 10 then "0" else "") ++ toString value

def environmentProps (environment : Browser.Application.Environment) : Props :=
  ⟨environment.path, toString environment.year ++ "-" ++ twoDigits environment.month ++ "-" ++ twoDigits environment.day⟩

def presentation (model : Model) : Browser.Application.Presentation := {
  title := pageTitle model.path ++ " · Harbor"
  dialogs := (if model.editor.isSome then #[{
    key := "editor", selector := "[data-dialog=editor]", initialFocus := "#task-title", fallbackFocus := "h1" }] else #[]) ++
    (if model.deleteCandidate.isSome then #[{
      key := "delete", selector := "[data-dialog=delete]", fallbackFocus := "h1" }] else #[]) }

def keyboard (model : Model) (event : Browser.Application.Keyboard) : Browser.Application.KeyboardResult Msg := Id.run do
  if event.composing || event.repeated then return {}
  if model.editor.isSome || model.deleteCandidate.isSome then
    if event.key == "Escape" then return {
      preventDefault := true, stopPropagation := true
      commands := #[.send (if model.deleteCandidate.isSome then .cancelDelete else .cancelEditor)] }
    return {}
  if (event.control || event.metaKey) && event.key.toLower == "k" then
    return { preventDefault := true, commands := #[.focus "#global-search"] }
  if event.editing || event.metaKey || event.control || event.alt then return {}
  if event.key == "/" then return { preventDefault := true, commands := #[.focus "#global-search"] }
  if event.key.toLower == "n" then return { preventDefault := true, commands := #[.send .newTask] }
  return {}

def application : Browser.Application.Description Props (ComponentState Props Model) Msg String where
  host := "#app"
  props := environmentProps
  route := validPath
  routeFocus := "h1"
  preferenceKeys := #["harbor.layout"]
  restorePreference key value :=
    if key == "harbor.layout" && value == some "board" then #[.setLayout "board"] else #[]
  presentation current := presentation current.state
  keyboard current event := keyboard current.state event
  output _ value :=
    if value.startsWith "route:" then #[.navigate (String.ofList (value.toList.drop 6))]
    else if value.startsWith "layout:" then #[.store "harbor.layout" (String.ofList (value.toList.drop 7))]
    else #[]
  modalBackground := ".sidebar,.workspace-main"
  modalBodyClass := "dialog-open"
  httpProviders := #["Web.Examples.Workspace.provider"]

end Web.Examples.Workspace
