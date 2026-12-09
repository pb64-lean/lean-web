import Wasm.Browser
import Wasm.BrowserEvents

namespace Web.Wasm.Window

open LeanWasm.Browser

def extensionName : String := "web.window"

private def textExtension (output : LeanWasm.Application.Codec Output) : Browser.Extension Lean.Json Output where
  name := extensionName
  input := LeanWasm.Application.Codec.json Lean.Json
  output := output

def hash : Task Browser.effects (Except HostError String) :=
  Browser.Extension.callText (textExtension (LeanWasm.Application.Codec.json String))
    (Lean.Json.arr #[Lean.toJson "hash.get"])

def setHash (value : String) (replace : Bool := false) : Task Browser.effects (Except HostError String) :=
  Browser.Extension.callText (textExtension (LeanWasm.Application.Codec.json String))
    (Lean.Json.arr #[Lean.toJson "hash.set", Lean.toJson value, Lean.toJson replace])

def assign (url : String) : Task Browser.effects (Except HostError Unit) :=
  Browser.Extension.callText (textExtension .unit)
    (Lean.Json.arr #[Lean.toJson "location.assign", Lean.toJson url])

def replace (url : String) : Task Browser.effects (Except HostError Unit) :=
  Browser.Extension.callText (textExtension .unit)
    (Lean.Json.arr #[Lean.toJson "location.replace", Lean.toJson url])

def writeClipboard (text : String) : Task Browser.effects (Except HostError Bool) :=
  Browser.Extension.callText (textExtension (LeanWasm.Application.Codec.json Bool))
    (Lean.Json.arr #[Lean.toJson "clipboard.writeText", Lean.toJson text])

def timezoneOffsetMinutes : Task Browser.effects (Except HostError Int) :=
  Browser.Extension.callText (textExtension (LeanWasm.Application.Codec.json Int))
    (Lean.Json.arr #[Lean.toJson "time.timezoneOffsetMinutes"])

def scrollToBottom (selector : String) : Task Browser.effects (Except HostError Bool) :=
  Browser.Extension.callText (textExtension (LeanWasm.Application.Codec.json Bool))
    (Lean.Json.arr #[Lean.toJson "dom.scrollToBottom", Lean.toJson selector])

def focus (selector : String) : Task Browser.effects (Except HostError Bool) :=
  Browser.Extension.callText (textExtension (LeanWasm.Application.Codec.json Bool))
    (Lean.Json.arr #[Lean.toJson "dom.focus", Lean.toJson selector])

def hashChanges (onHash : String → Msg) (onError : String → Msg) :
    Subscription Browser.Events.effects Msg :=
  Browser.Events.subscribe (Browser.Events.extension extensionName "hashchange")
    (fun raw =>
      match Lean.Json.parse raw >>= Lean.Json.getStr? with
      | .ok value => onHash value
      | .error _ => onHash raw)
    onError

end Web.Wasm.Window
