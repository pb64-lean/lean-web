import Syntax.Html
import Wasm.Application

open scoped Web.Syntax

namespace Web.Integration.WasmForeignFixture

structure PickerProps where
  version : String
  label : String

private def pickerPropsCodec : Web.Codec PickerProps where
  encode value := .object [("version", .string value.version), ("label", .string value.label)]
  decode value := do
    let fields ← Codec.objectFields ["version", "label"] value
    return {
      version := ← Codec.requiredField "version" Codec.string fields
      label := ← Codec.requiredField "label" Codec.string fields
    }

structure PickerResult where
  kind : String
  value : String

private def pickerResultCodec : Web.Codec PickerResult where
  encode value := .object [("kind", .string value.kind), ("value", .string value.value)]
  decode value := do
    let fields ← Codec.objectFields ["kind", "value"] value
    return {
      kind := ← Codec.requiredField "kind" Codec.string fields
      value := ← Codec.requiredField "value" Codec.string fields
    }

structure Model where
  version : Nat := 0
  shown : Bool := true
  messages : List String := []
  failure : String := ""

inductive Msg where
  | advance
  | foreign (version : String) (result : PickerResult)

private def htmlAttr (name value : String) : Html.Attribute :=
  .text ⟨none, name⟩ (some value)

private def button (identity label : String) (message : Msg) : Html Msg :=
  html! button [id := identity, type := "button", on click := fun _ => some message] {
    {Html.text label}
  }

private def picker (model : Model) : Html Msg :=
  let version := toString model.version
  .foreign {
    identity := "picker"
    adapter := "fixture.picker"
    host := ⟨.html, "section"⟩
    attributes := [htmlAttr "id" "picker"]
  } (.typed pickerPropsCodec pickerResultCodec {
    version
    label := "Picker " ++ version
  } fun result => some (.foreign version result))

private def view (model : Model) : Html Msg :=
  html! main [id := "foreign-fixture"] {
    h1 { "Typed foreign boundary" },
    output [id := "version"] { {Html.text (toString model.version)} },
    output [id := "messages"] { {Html.text (String.intercalate "|" model.messages)} },
    output [id := "failure"] { {Html.text model.failure} },
    {button "advance" "Advance props" .advance},
    {Html.conditional "picker-presence" model.shown (picker model)
      (.element ⟨.html, "p"⟩ [htmlAttr "id" "removed"] [] [] [.text "Boundary removed"])}
  }

private def update (_ : Unit) (model : Model) : Msg → Step EffectSig.empty Model Msg Empty
  | .advance => .stay { model with version := model.version + 1 }
  | .foreign version result =>
      let next := model.messages ++ [version ++ ":" ++ result.kind ++ ":" ++ result.value]
      .stay { model with shown := if result.kind == "hide" then false else model.shown, messages := next }

def component : Component EffectSig.empty Unit Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ model := .stay model
  update := update
  view _ := view

def application : Browser.Application.Description Unit (ComponentState Unit Model) Msg Empty where
  host := "#foreign-root"
  props _ := ()
  presentation _ := { title := "Typed foreign boundary" }

def settings : Wasm.Application.Settings EffectSig.empty Unit Model Msg Empty where
  component := component
  interpreter := .empty
  application := application
  recover := fun _ model message => .ok (.stay { model with shown := false, failure := message })

end Web.Integration.WasmForeignFixture
