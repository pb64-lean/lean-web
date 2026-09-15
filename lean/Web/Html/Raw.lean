import Html.Types

namespace Web.Html.Raw

inductive Source where
  | deliberatelyTrusted (markup : String)
  | sanitize (name : String) (input : String)
  deriving DecidableEq, Repr

inductive Policy where
  | deliberatelyTrusted
  | sanitize (name : String)
  deriving DecidableEq, Repr

def Policy.source (policy : Policy) (markup : String) : Source := match policy with
  | .deliberatelyTrusted => .deliberatelyTrusted markup
  | .sanitize name => .sanitize name markup

inductive ServerMode where
  | reject
  | placeholder
  | render
  deriving DecidableEq, Repr

structure Boundary where
  identity : String
  host : ElementName := ⟨.html, "div"⟩
  attributes : List Attribute := []
  source : Source
  server : ServerMode := .reject
  deriving DecidableEq, Repr

def validHost (name : ElementName) : Bool :=
  (name.space == .html || name.space == .custom "http://www.w3.org/1999/xhtml") &&
    ["div", "span", "section", "article", "aside", "header", "footer",
    "main", "nav", "figure", "figcaption", "blockquote", "address", "details", "dialog",
    "p", "pre", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot",
    "tr", "td", "th", "fieldset", "legend", "form", "label", "button", "a", "strong",
    "em", "b", "i", "u", "s", "small", "mark", "code", "samp", "kbd", "var", "sub",
    "sup", "h1", "h2", "h3", "h4", "h5", "h6"].contains name.localName

def Boundary.valid (boundary : Boundary) : Bool :=
  !boundary.identity.isEmpty && validHost boundary.host && match boundary.source with
    | .deliberatelyTrusted _ => true
    | .sanitize name _ => !name.isEmpty

end Web.Html.Raw
