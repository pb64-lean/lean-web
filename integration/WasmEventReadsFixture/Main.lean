import Syntax.Html
import Wasm.Application

namespace Web.Integration.WasmEventReadsFixture

open scoped Web.Syntax

structure Model where
  scroll : Codec.Value := .null
  media : Codec.Value := .null
  customData : Codec.Value := .null

inductive Msg where
  | scroll (value : Codec.Value)
  | media (value : Codec.Value)
  | customEvent (value : Codec.Value)

private def json (value : Codec.Value) : String :=
  match Codec.serialize value with | .ok text => text | .error _ => "invalid"

private def binding (eventType : String) (reads : List Html.EventRead)
    (message : Codec.Value → Msg) : Html.EventBinding Msg := {
  eventType := .custom eventType
  reads
  handle := fun data => some (message (.object data.properties))
}

private def htmlAttribute (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def component : Component EffectSig.empty Unit Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := .stay <| match message with
    | .scroll value => { state with scroll := value }
    | .media value => { state with media := value }
    | .customEvent value => { state with customData := value }
  view _ state := html! main {
    h1 { "Named event properties" },
    output [id := "scroll-result"] { {json state.scroll} },
    output [id := "media-result"] { {json state.media} },
    output [id := "custom-result"] { {json state.customData} },
    {.element ⟨.html, "div"⟩ [htmlAttribute "id" "scroller"] [] [
      binding "scroll" [.target "top" "scrollTop", .target "left" "scrollLeft"] .scroll]
      [.element ⟨.html, "div"⟩ [htmlAttribute "class" "spacer"] [] [] [.text "Scroll area"]]},
    {.element ⟨.html, "video"⟩ [htmlAttribute "id" "media"] [] [
      binding "volumechange" [.currentTarget "volume" "volume", .currentTarget "muted" "muted",
        .currentTarget "paused" "paused"] .media] []},
    {.element ⟨.html, "div"⟩ [htmlAttribute "id" "custom", htmlAttribute "data-token" "component"] [] [
      binding "inventory-change" [⟨"id", ["detail", "item", "id"]⟩,
        ⟨"enabled", ["detail", "enabled"]⟩, ⟨"tags", ["detail", "tags"]⟩,
        ⟨"missing", ["detail", "absent"]⟩, ⟨"token", ["target", "dataset", "token"]⟩] .customEvent] []}
  }

def settings : Wasm.Application.Settings EffectSig.empty Unit Model Msg Empty where
  component := component
  interpreter := .empty
  application := { host := "#app", props := fun _ => (), presentation := fun _ => { title := "Named event properties" } }

end Web.Integration.WasmEventReadsFixture
