import Render.Model
import Render.Paths

namespace Web.Render

def Identity.hydrationSchema (identity : Identity) : Codec.Value := .object [
  ("build", .string identity.build), ("template", .string identity.template),
  ("schema", .number (toString identity.schema)), ("runtimeAbi", .number (toString identity.runtimeAbi)),
  ("protocol", .number (toString identity.protocol)), ("viewFormat", .number (toString identity.viewFormat))]

def rootAttributes (identity : Identity) : String :=
  String.join (([("id", identity.root), ("data-web-root", identity.root), ("data-web-build", identity.build),
    ("data-web-abi", toString identity.runtimeAbi), ("data-web-protocol", toString identity.protocol),
    ("data-web-schema", toString identity.schema), ("data-web-template", identity.template),
    ("data-web-view", toString identity.viewFormat)] : List (String × String)).map fun (key, value) =>
      " " ++ key ++ "=\"" ++ escapeAttribute value ++ "\"")

def root (identity : Identity) (view : Html Msg) (options : Options := {}) : Except Diagnostic String := do
  if identity.root.isEmpty || identity.build.isEmpty || identity.template.isEmpty ||
      identity.root.toList.any (fun character => character.toNat ≤ 32) ||
      [identity.build, identity.template].any (fun value => value.toList.contains (Char.ofNat 0)) then
    throw ⟨"root-identity", [], none⟩
  let content ← html view options
  return "<div" ++ rootAttributes identity ++ ">" ++ content ++ "</div>"

def inlineEnvelope (initial : Codec Initial) (snapshot : Codec Snapshot)
    (value : Envelope Initial Snapshot) (limits : Codec.Limits := {}) : Except Codec.Error String := do
  let text ← value.encode initial snapshot limits true
  return "<script type=\"application/json\" data-web-envelope=\"" ++ escapeAttribute value.identity.root ++ "\">" ++ text ++ "</script>"

namespace Document

def stylesSlot : String := "@@STYLES@@"

def entrySlot : String := "@@ENTRY@@"

inductive ColorScheme where
  | normal
  | light
  | dark
  | lightDark
  | darkLight
  | onlyLight
  deriving DecidableEq, Repr

def ColorScheme.render : ColorScheme → String
  | .normal => "normal"
  | .light => "light"
  | .dark => "dark"
  | .lightDark => "light dark"
  | .darkLight => "dark light"
  | .onlyLight => "only light"

inductive MetadataField where
  | name
  | property
  | httpEquiv
  deriving DecidableEq, Repr

structure Metadata where
  field : MetadataField
  key : String
  content : String
  deriving DecidableEq, Repr

def Metadata.named (name content : String) : Metadata := ⟨.name, name, content⟩

def Metadata.property (property content : String) : Metadata := ⟨.property, property, content⟩

def Metadata.httpEquiv (name content : String) : Metadata := ⟨.httpEquiv, name, content⟩

def Metadata.viewport : Metadata := .named "viewport" "width=device-width, initial-scale=1"

def Metadata.colorScheme (scheme : ColorScheme) : Metadata := .named "color-scheme" scheme.render

def Metadata.themeColor (color : String) : Metadata := .named "theme-color" color

structure ModuleScript where
  source : String
  asynchronous : Bool := false
  deriving DecidableEq, Repr

inductive HeadItem where
  | styles
  | stylesheet (source : String) (media : Option String := none)
  | modulePreload (source : String)
  | moduleScript (script : ModuleScript)
  deriving DecidableEq, Repr

structure Mount where
  element : Html.ElementName := ⟨.html, "div"⟩
  id : String
  attributes : List Html.Attribute := []
  children : List (Html Empty) := []

inductive BodyItem where
  | html (content : Html Empty)
  | mount (root : Mount)
  | moduleScript (script : ModuleScript)
  | entry

end Document

structure Document where
  language : String := "en"
  title : String
  metadata : List Document.Metadata := []
  head : List Document.HeadItem := [.styles]
  body : List Document.BodyItem

namespace Document

private def issue (code : String) : Diagnostic := ⟨code, [], none⟩

private def noNull (value : String) : Bool := !value.toList.contains (Char.ofNat 0)

private def validLanguage (value : String) : Bool :=
  let characters := value.toList
  !characters.isEmpty && characters.length ≤ 63 &&
    characters.head!.isAlpha && characters.head!.toNat < 128 &&
    characters.all fun character =>
      character.toNat < 128 && (character.isAlphanum || character == '-')

private def renderMetadata (metadata : Metadata) : Except Diagnostic String := do
  if metadata.key.isEmpty || !noNull metadata.key || !noNull metadata.content then
    throw (issue "document-metadata")
  let fieldName := match metadata.field with
    | .name => "name"
    | .property => "property"
    | .httpEquiv => "http-equiv"
  return "<meta " ++ fieldName ++ "=\"" ++ escapeAttribute metadata.key ++
    "\" content=\"" ++ escapeAttribute metadata.content ++ "\">"

private def renderScript (script : ModuleScript) : Except Diagnostic String := do
  if script.source.isEmpty || !noNull script.source then throw (issue "document-script")
  return "<script type=\"module\" src=\"" ++ escapeAttribute script.source ++ "\"" ++
    (if script.asynchronous then " async" else "") ++ "></script>"

private def renderHead : HeadItem → Except Diagnostic String
  | .styles => pure stylesSlot
  | .stylesheet source media => do
      if source.isEmpty || !noNull source || media.any (!noNull ·) then
        throw (issue "document-stylesheet")
      let mediaAttribute := match media with
        | none => ""
        | some value => " media=\"" ++ escapeAttribute value ++ "\""
      return "<link rel=\"stylesheet\" href=\"" ++ escapeAttribute source ++ "\"" ++
        mediaAttribute ++ ">"
  | .modulePreload source => do
      if source.isEmpty || !noNull source then throw (issue "document-module-preload")
      return "<link rel=\"modulepreload\" href=\"" ++ escapeAttribute source ++ "\">"
  | .moduleScript script => renderScript script

private def renderBody (options : Options) : BodyItem → Except Diagnostic String
  | .html content => html content options { parent := ⟨.html, "body"⟩, ancestors := ["html"] }
  | .mount root => do
      if root.element.space != .html || root.id.isEmpty ||
          root.id.toList.any (fun character => character.toNat ≤ 32 || character.toNat == 127) ||
          voidElements.contains root.element.localName then
        throw (issue "document-mount")
      html (.element root.element
        (.text ⟨none, "id"⟩ (some root.id) :: root.attributes) [] [] root.children)
        options { parent := ⟨.html, "body"⟩, ancestors := ["html"] }
  | .moduleScript script => renderScript script
  | .entry => pure ("<script type=\"module\" src=\"" ++ entrySlot ++ "\"></script>")

def application (title root : String) (metadata : List Metadata := []) : Web.Render.Document := {
  title
  metadata := .viewport :: metadata
  body := [.mount {
    id := root
    children := [
      .element ⟨.html, "p"⟩ [.text ⟨none, "role"⟩ (some "status")] [] [] [.text "Loading application…"]
    ]
  }, .entry]
}

def renderTemplate (page : Web.Render.Document) (options : Options := {}) : Except Diagnostic String := do
  if !validLanguage page.language then throw (issue "document-language")
  if page.title.isEmpty || !noNull page.title then throw (issue "document-title")
  if (page.head.filter fun item => match item with | .styles => true | _ => false).length != 1 then
    throw (issue "document-styles-slot")
  if (page.body.filter fun item => match item with | .mount _ => true | _ => false).length != 1 then
    throw (issue "document-mount-slot")
  if (page.body.filter fun item => match item with | .entry => true | _ => false).length != 1 then
    throw (issue "document-entry-slot")
  let metadata ← page.metadata.mapM renderMetadata
  let head ← page.head.mapM renderHead
  let body ← page.body.mapM (renderBody options)
  let output := "<!doctype html>\n<html lang=\"" ++ page.language ++ "\"><head>" ++
    "<meta charset=\"utf-8\">" ++ String.join metadata ++ "<title>" ++
    escapeText page.title ++ "</title>" ++ String.join head ++ "</head><body>" ++
    String.join body ++ "</body></html>\n"
  if (output.splitOn stylesSlot).length != 2 || (output.splitOn entrySlot).length != 2 then
    throw (issue "document-reserved-slot")
  if output.utf8ByteSize > options.maxBytes then throw (issue "byte-limit")
  return output

end Document

end Web.Render
