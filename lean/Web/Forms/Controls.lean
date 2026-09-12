import Forms.Model
import Html.Model

namespace Web.Forms

def textInput (binding : Html.ControlBinding Msg) (attributes : List Html.Attribute := [])
    (properties : List Html.Property := []) : Html Msg :=
  .control binding (.element ⟨.html, "input"⟩ attributes properties [] [])

def textArea (binding : Html.ControlBinding Msg) (attributes : List Html.Attribute := [])
    (properties : List Html.Property := []) : Html Msg :=
  .control binding (.element ⟨.html, "textarea"⟩ attributes properties [] [])

def decimalInput (binding : Html.ControlBinding Msg) (attributes : List Html.Attribute := [])
    (properties : List Html.Property := []) : Html Msg :=
  textInput binding
    (.text ⟨none, "type"⟩ (some "text") :: .text ⟨none, "inputmode"⟩ (some "decimal") :: attributes) properties

def checkbox (binding : Html.ControlBinding Msg) (attributes : List Html.Attribute := [])
    (properties : List Html.Property := []) : Html Msg :=
  .control binding (.element ⟨.html, "input"⟩
    (.text ⟨none, "type"⟩ (some "checkbox") :: attributes) properties [] [])

def select (binding : Html.ControlBinding Msg) (options : List (String × String))
    (attributes : List Html.Attribute := []) (properties : List Html.Property := []) : Html Msg :=
  .control binding (.element ⟨.html, "select"⟩ attributes properties []
    (options.map fun (value, label) => .element ⟨.html, "option"⟩
      [.text ⟨none, "value"⟩ (some value)] [] [] [.text label]))

def form (binding : Html.FormBinding Msg) (attributes : List Html.Attribute)
    (children : List (Html Msg)) : Html Msg :=
  .form binding (.element ⟨.html, "form"⟩ attributes [] [] children)

end Web.Forms
