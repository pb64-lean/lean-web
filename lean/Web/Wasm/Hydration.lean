import Render.Hydration
import Wasm.View

namespace Web.Wasm.Hydration

abbrev Settings (Props State Snapshot : Type) := Render.Hydration.Settings Props State Snapshot

def Settings.initialize (settings : Settings Props State Snapshot)
    (component : Component effects Props State Msg Output (Html Msg))
    (props : Props) (source : Option String) : Except String (ComponentState Props State) :=
  Render.Hydration.Settings.initialize settings component props source

def Settings.body (settings : Settings Props State Snapshot)
    (component : Component effects Props State Msg Output (Html Msg))
    (payload : Render.Payload Props Snapshot) : Except String Render.Document.BodyItem :=
  Render.Hydration.Settings.body settings component payload (fun view => some <$> encodeViewValue view)

def Settings.deferred [Monad m] (settings : Settings Props State Snapshot)
    (component : Component effects Props State Msg Output (Html Msg))
    (load : m (Except String (Render.Payload Props Snapshot))) :
    m (Except Render.Diagnostic Render.Document.BodyItem) := do
  let result := (← load).bind (settings.body component)
  return result.mapError (fun _ => ⟨"document-hydration", [], none⟩)

end Web.Wasm.Hydration
