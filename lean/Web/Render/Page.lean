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

inductive LinkRelation where
  | alternate
  | canonical
  | dnsPrefetch
  | icon
  | manifest
  | modulePreload
  | preconnect
  | prefetch
  | preload
  | stylesheet
  | extension (name : String)
  deriving DecidableEq, Repr

inductive FetchDestination where
  | audio | document | embed | fetch | font | image | object | script | style | track | video | worker
  deriving DecidableEq, Repr

def FetchDestination.render : FetchDestination → String
  | .audio => "audio" | .document => "document" | .embed => "embed" | .fetch => "fetch"
  | .font => "font" | .image => "image" | .object => "object" | .script => "script"
  | .style => "style" | .track => "track" | .video => "video" | .worker => "worker"

inductive CrossOrigin where
  | anonymous
  | useCredentials
  deriving DecidableEq, Repr

def CrossOrigin.render : CrossOrigin → String
  | .anonymous => "anonymous"
  | .useCredentials => "use-credentials"

inductive FetchPriority where
  | auto | high | low
  deriving DecidableEq, Repr

def FetchPriority.render : FetchPriority → String
  | .auto => "auto" | .high => "high" | .low => "low"

structure Link where
  relations : List LinkRelation
  href : String
  destination : Option FetchDestination := none
  media : Option String := none
  mimeType : Option String := none
  sizes : List String := []
  crossOrigin : Option CrossOrigin := none
  integrity : Option String := none
  fetchPriority : Option FetchPriority := none
  deriving DecidableEq, Repr

def Link.canonical (href : String) : Link := { relations := [.canonical], href }
def Link.icon (href : String) (mimeType : Option String := none) (sizes : List String := []) : Link :=
  { relations := [.icon], href, mimeType, sizes }
def Link.manifest (href : String) : Link := { relations := [.manifest], href }
def Link.preconnect (href : String) (crossOrigin : Option CrossOrigin := none) : Link :=
  { relations := [.preconnect], href, crossOrigin }
def Link.preload (href : String) (destination : FetchDestination) : Link :=
  { relations := [.preload], href, destination := some destination }

structure Base where
  href : String
  target : Option String := none
  deriving DecidableEq, Repr

inductive DataScriptKind where
  | jsonLd
  | importMap
  | speculationRules
  deriving DecidableEq, Repr

structure DataScript where
  kind : DataScriptKind
  value : Codec.Value
  limits : Codec.Limits := {}

def DataScript.jsonLd (value : Codec.Value) (limits : Codec.Limits := {}) : DataScript :=
  { kind := .jsonLd, value, limits }
def DataScript.importMap (value : Codec.Value) (limits : Codec.Limits := {}) : DataScript :=
  { kind := .importMap, value, limits }
def DataScript.speculationRules (value : Codec.Value) (limits : Codec.Limits := {}) : DataScript :=
  { kind := .speculationRules, value, limits }

inductive HeadItem where
  | styles
  | stylesheet (source : String) (media : Option String := none)
  | modulePreload (source : String)
  | moduleScript (script : ModuleScript)
  | link (link : Link)
  | base (base : Base)
  | dataScript (script : DataScript)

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
  head : List Document.HeadItem := []
  body : List Document.BodyItem

namespace Document

private def issue (code : String) : Diagnostic := ⟨code, [], none⟩

private def noNull (value : String) : Bool := !value.toList.contains (Char.ofNat 0)

private def validUrl (value : String) : Bool :=
  !value.isEmpty && noNull value && Html.allowsUrlScheme value

private def htmlToken (value : String) : Bool :=
  !value.isEmpty && value.toList.all fun character =>
    character.toNat > 32 && character.toNat != 127

private def asciiWhitespace (character : Char) : Bool :=
  character == ' ' || character == '\t' || character == '\n' || character == '\r' ||
    character.toNat == 12

private def normalizedToken (value : String) : String :=
  (String.ofList (value.toList.filter (!asciiWhitespace ·))).toLower

private def validLanguage (value : String) : Bool :=
  let characters := value.toList
  !characters.isEmpty && characters.length ≤ 63 &&
    characters.head!.isAlpha && characters.head!.toNat < 128 &&
    characters.all fun character =>
      character.toNat < 128 && (character.isAlphanum || character == '-')

private def renderMetadata (metadata : Metadata) : Except Diagnostic String := do
  if metadata.key.isEmpty || !noNull metadata.key || !noNull metadata.content then
    throw (issue "document-metadata")
  if metadata.field == .httpEquiv && normalizedToken metadata.key == "refresh" then
    throw (issue "document-metadata")
  let fieldName := match metadata.field with
    | .name => "name"
    | .property => "property"
    | .httpEquiv => "http-equiv"
  return "<meta " ++ fieldName ++ "=\"" ++ escapeAttribute metadata.key ++
    "\" content=\"" ++ escapeAttribute metadata.content ++ "\">"

private def renderScript (script : ModuleScript) : Except Diagnostic String := do
  if !validUrl script.source then throw (issue "document-script")
  return "<script type=\"module\" src=\"" ++ escapeAttribute script.source ++ "\"" ++
    (if script.asynchronous then " async" else "") ++ "></script>"

private def LinkRelation.render : LinkRelation → Except Diagnostic String
  | .alternate => pure "alternate"
  | .canonical => pure "canonical"
  | .dnsPrefetch => pure "dns-prefetch"
  | .icon => pure "icon"
  | .manifest => pure "manifest"
  | .modulePreload => pure "modulepreload"
  | .preconnect => pure "preconnect"
  | .prefetch => pure "prefetch"
  | .preload => pure "preload"
  | .stylesheet => pure "stylesheet"
  | .extension name => do
      if !htmlToken name then throw (issue "document-link")
      return name

private def optionalAttribute (name : String) : Option String → String
  | none => ""
  | some value => " " ++ name ++ "=\"" ++ escapeAttribute value ++ "\""

private def renderLink (link : Link) : Except Diagnostic String := do
  if link.relations.isEmpty || !validUrl link.href ||
      link.media.any (!noNull ·) || link.mimeType.any (!htmlToken ·) ||
      link.sizes.any (!htmlToken ·) || link.integrity.any (!noNull ·) then
    throw (issue "document-link")
  let relations ← link.relations.mapM LinkRelation.render
  if relations.eraseDups.length != relations.length then throw (issue "document-link")
  if relations.contains "preload" && link.destination.isNone then throw (issue "document-link")
  return "<link rel=\"" ++ String.intercalate " " relations ++ "\" href=\"" ++
    escapeAttribute link.href ++ "\"" ++
    optionalAttribute "as" (link.destination.map FetchDestination.render) ++
    optionalAttribute "media" link.media ++ optionalAttribute "type" link.mimeType ++
    optionalAttribute "sizes" (if link.sizes.isEmpty then none else some (String.intercalate " " link.sizes)) ++
    optionalAttribute "crossorigin" (link.crossOrigin.map CrossOrigin.render) ++
    optionalAttribute "integrity" link.integrity ++
    optionalAttribute "fetchpriority" (link.fetchPriority.map FetchPriority.render) ++ ">"

private def renderBase (base : Base) : Except Diagnostic String := do
  if !validUrl base.href || base.target.any (!htmlToken ·) then throw (issue "document-base")
  return "<base href=\"" ++ escapeAttribute base.href ++ "\"" ++
    optionalAttribute "target" base.target ++ ">"

private def renderDataScript (script : DataScript) : Except Diagnostic String := do
  if script.kind != .jsonLd then
    let .object _ := script.value | throw (issue "document-data-script")
  let type := match script.kind with
    | .jsonLd => "application/ld+json"
    | .importMap => "importmap"
    | .speculationRules => "speculationrules"
  let value ← match Codec.serialize script.value script.limits true with
    | .ok value => pure value
    | .error _ => throw (issue "document-data-script")
  return "<script type=\"" ++ type ++ "\">" ++ value ++ "</script>"

private def renderHead : HeadItem → Except Diagnostic String
  | .styles => pure stylesSlot
  | .stylesheet source media => do
      renderLink { relations := [.stylesheet], href := source, media }
  | .modulePreload source => renderLink { relations := [.modulePreload], href := source }
  | .moduleScript script => renderScript script
  | .link link => renderLink link
  | .base base => renderBase base
  | .dataScript script => renderDataScript script

private def renderBody (options : Options) : BodyItem → Except Diagnostic String
  | .html content => staticHtml content options { parent := ⟨.html, "body"⟩, ancestors := ["html"] }
  | .mount root => do
      if root.element.space != .html || root.id.isEmpty ||
          root.id.toList.any (fun character => character.toNat ≤ 32 || character.toNat == 127) ||
          voidElements.contains root.element.localName then
        throw (issue "document-mount")
      staticHtml (.element root.element
        (.text ⟨none, "id"⟩ (some root.id) :: root.attributes) [] [] root.children)
        options { parent := ⟨.html, "body"⟩, ancestors := ["html"] }
  | .moduleScript script => renderScript script
  | .entry => pure ("<script type=\"module\" src=\"" ++ entrySlot ++ "\"></script>")

def application (title root : String) (metadata : List Metadata := []) : Web.Render.Document := {
  title
  metadata := .viewport :: metadata
  head := [.styles]
  body := [.mount {
    id := root
    children := [
      .element ⟨.html, "p"⟩ [.text ⟨none, "role"⟩ (some "status")] [] [] [.text "Loading application…"]
    ]
  }, .entry]
}

def staticPage (title : String) (content : List (Html Empty))
    (metadata : List Metadata := []) (head : List HeadItem := []) : Web.Render.Document := {
  title
  metadata := .viewport :: metadata
  head
  body := content.map BodyItem.html
}

private def renderDocument (page : Web.Render.Document) (options : Options) : Except Diagnostic String := do
  if !validLanguage page.language then throw (issue "document-language")
  if page.title.isEmpty || !noNull page.title then throw (issue "document-title")
  if (page.head.filter fun item => match item with | .base _ => true | _ => false).length > 1 then
    throw (issue "document-base")
  let metadata ← page.metadata.mapM renderMetadata
  let head ← page.head.mapM renderHead
  let body ← page.body.mapM (renderBody options)
  let output := "<!doctype html>\n<html lang=\"" ++ page.language ++ "\"><head>" ++
    "<meta charset=\"utf-8\">" ++ String.join metadata ++ "<title>" ++
    escapeText page.title ++ "</title>" ++ String.join head ++ "</head><body>" ++
    String.join body ++ "</body></html>\n"
  if output.utf8ByteSize > options.maxBytes then throw (issue "byte-limit")
  return output

def render (page : Web.Render.Document) (options : Options := {}) : Except Diagnostic String := do
  if page.head.any fun item => match item with | .styles => true | _ => false then
    throw (issue "document-unresolved-slot")
  if page.body.any fun item => match item with | .entry => true | _ => false then
    throw (issue "document-unresolved-slot")
  let output ← renderDocument page options
  if output.contains stylesSlot || output.contains entrySlot then throw (issue "document-reserved-slot")
  return output

def renderTemplate (page : Web.Render.Document) (options : Options := {}) : Except Diagnostic String := do
  if (page.head.filter fun item => match item with | .styles => true | _ => false).length != 1 then
    throw (issue "document-styles-slot")
  if (page.body.filter fun item => match item with | .mount _ => true | _ => false).length != 1 then
    throw (issue "document-mount-slot")
  if (page.body.filter fun item => match item with | .entry => true | _ => false).length != 1 then
    throw (issue "document-entry-slot")
  let output ← renderDocument page options
  if (output.splitOn stylesSlot).length != 2 || (output.splitOn entrySlot).length != 2 then
    throw (issue "document-reserved-slot")
  return output

end Document

end Web.Render
