import Css.Model
import Html.Types

namespace Web.Css

def classes (names : List ClassName) : Except String Web.Html.Attribute := do
  names.forM ClassName.validate
  return .text ⟨none, "class"⟩ (some (String.intercalate " " (names.map ClassName.name)))

def ClassName.attribute (name : ClassName) : Except String Web.Html.Attribute := classes [name]

def Id.attribute (name : Id) : Except String Web.Html.Attribute := do
  name.validate
  return .text ⟨none, "id"⟩ (some name.name)

def inlineStyle (declarations : List Declaration) (resolve : AssetResolver := noAssets) :
    Except String Web.Html.Attribute := do
  return .text ⟨none, "style"⟩
    (some (String.join (← declarations.mapM fun declaration => declaration.render resolve)))

end Web.Css
