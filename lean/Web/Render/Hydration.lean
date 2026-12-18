import Render.Page
import Html.Map

namespace Web.Render.Hydration

structure Settings (Props State Snapshot : Type) where
  identity : Render.Identity
  rootAttributes : List Html.Attribute := []
  propsCodec : Codec Props
  snapshotCodec : Codec Snapshot
  restore : Props → Snapshot → Except String State
  limits : Codec.Limits := {}

def Settings.initialize (settings : Settings Props State Snapshot)
    (component : Component effects Props State Msg Output (Html Msg))
    (props : Props) (source : Option String) : Except String (ComponentState Props State) := do
  match source with
  | none => return component.initialState props
  | some source =>
    let envelope ← (Render.Envelope.decode settings.identity settings.propsCodec
      settings.snapshotCodec source settings.limits).mapError reprStr
    Render.startup component settings.restore envelope.payload

def Settings.body (settings : Settings Props State Snapshot)
    (component : Component effects Props State Msg Output (Html Msg))
    (payload : Render.Payload Props Snapshot)
    (bindings : Html Msg → Except String (Option Codec.Value) := fun _ => .ok none) :
    Except String Render.Document.BodyItem := do
  let state ← Render.startup component settings.restore payload
  let view := component.view state.props state.state
  let envelope : Render.Envelope Props Snapshot := {
    identity := settings.identity
    payload
    paths := Render.paths view
    bindings := ← bindings view
  }
  let value := (Render.Envelope.codec settings.propsCodec settings.snapshotCodec).encode envelope
  let _ ← (Codec.serialize value settings.limits true).mapError reprStr
  return .hydrated settings.identity (view.map fun _ => ()) value settings.rootAttributes settings.limits

def Settings.deferred [Monad m] (settings : Settings Props State Snapshot)
    (component : Component effects Props State Msg Output (Html Msg))
    (load : m (Except String (Render.Payload Props Snapshot))) :
    m (Except Render.Diagnostic Render.Document.BodyItem) := do
  let result := (← load).bind (settings.body component)
  return result.mapError (fun _ => ⟨"document-hydration", [], none⟩)

end Web.Render.Hydration
