import Browser.Application.Model
import Compiler.Emit

namespace Web.Browser.Application

def exports : Array Compiler.JavaScript.Export := #[
  ⟨``environment, "applicationEnvironment", #[]⟩,
  ⟨``keyboard, "applicationKeyboard", #[]⟩,
  ⟨``host, "applicationHost", #[]⟩,
  ⟨``props, "applicationProps", #[]⟩,
  ⟨``route, "applicationRoute", #[]⟩,
  ⟨``routeFocus, "applicationRouteFocus", #[]⟩,
  ⟨``preferenceKeys, "applicationPreferenceKeys", #[]⟩,
  ⟨``restorePreference, "applicationRestorePreference", #[]⟩,
  ⟨``presentation, "applicationPresentation", #[]⟩,
  ⟨``onKeyboard, "applicationOnKeyboard", #[]⟩,
  ⟨``output, "applicationOutput", #[]⟩,
  ⟨``modalBackground, "applicationModalBackground", #[]⟩,
  ⟨``modalBodyClass, "applicationModalBodyClass", #[]⟩,
  ⟨``httpProviders, "applicationHttpProviders", #[]⟩,
  ⟨``title, "applicationTitle", #[]⟩,
  ⟨``dialogs, "applicationDialogs", #[]⟩,
  ⟨``dialogKey, "applicationDialogKey", #[]⟩,
  ⟨``dialogSelector, "applicationDialogSelector", #[]⟩,
  ⟨``dialogInitialFocus, "applicationDialogInitialFocus", #[]⟩,
  ⟨``dialogFallbackFocus, "applicationDialogFallbackFocus", #[]⟩,
  ⟨``preventDefault, "applicationPreventDefault", #[]⟩,
  ⟨``stopPropagation, "applicationStopPropagation", #[]⟩,
  ⟨``commands, "applicationCommands", #[]⟩,
  ⟨``commandKind, "applicationCommandKind", #[]⟩,
  ⟨``commandMessages, "applicationCommandMessages", #[]⟩,
  ⟨``commandFirst, "applicationCommandFirst", #[]⟩,
  ⟨``commandSecond, "applicationCommandSecond", #[]⟩
]

end Web.Browser.Application
