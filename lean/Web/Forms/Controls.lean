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

def fileInput (binding : Html.ControlBinding Msg) (attributes : List Html.Attribute := [])
    (properties : List Html.Property := []) : Html Msg :=
  .control binding (.element ⟨.html, "input"⟩
    (.text ⟨none, "type"⟩ (some "file") :: attributes) properties [] [])

/-- The default preformatted host preserves whitespace; custom hosts use their own whitespace styling. -/
def editableText (binding : Html.ControlBinding Msg) (attributes : List Html.Attribute := [])
    (host : Html.ElementName := ⟨.html, "pre"⟩) : Html Msg :=
  .control {binding with surface := .plainEditable} (.element host attributes [] [] [])

def editableMarkup (binding : Html.ControlBinding Msg) (policy : Html.Raw.Policy)
    (attributes : List Html.Attribute := []) (host : Html.ElementName := ⟨.html, "div"⟩) : Html Msg :=
  .control {binding with surface := .richEditable policy} (.element host attributes [] [] [])

def form (binding : Html.FormBinding Msg) (attributes : List Html.Attribute)
    (children : List (Html Msg)) : Html Msg :=
  .form binding (.element ⟨.html, "form"⟩ attributes [] [] children)

end Web.Forms
