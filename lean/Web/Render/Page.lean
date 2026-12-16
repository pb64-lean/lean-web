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

inductive ReferrerPolicy where
  | noReferrer
  | noReferrerWhenDowngrade
  | origin
  | originWhenCrossOrigin
  | sameOrigin
  | strictOrigin
  | strictOriginWhenCrossOrigin
  | unsafeUrl
  deriving DecidableEq, Repr

def ReferrerPolicy.render : ReferrerPolicy → String
  | .noReferrer => "no-referrer"
  | .noReferrerWhenDowngrade => "no-referrer-when-downgrade"
  | .origin => "origin"
  | .originWhenCrossOrigin => "origin-when-cross-origin"
  | .sameOrigin => "same-origin"
  | .strictOrigin => "strict-origin"
  | .strictOriginWhenCrossOrigin => "strict-origin-when-cross-origin"
  | .unsafeUrl => "unsafe-url"

structure ScriptOptions where
  asynchronous : Bool := false
  crossOrigin : Option CrossOrigin := none
  integrity : Option String := none
  referrerPolicy : Option ReferrerPolicy := none
  fetchPriority : Option FetchPriority := none
  nonce : Option String := none
  deriving DecidableEq, Repr

structure ModuleScript where
  source : String
  asynchronous : Bool := false
  crossOrigin : Option CrossOrigin := none
  integrity : Option String := none
  referrerPolicy : Option ReferrerPolicy := none
  fetchPriority : Option FetchPriority := none
  nonce : Option String := none
  deriving DecidableEq, Repr

structure ClassicScript where
  source : String
  asynchronous : Bool := false
  deferred : Bool := false
  crossOrigin : Option CrossOrigin := none
  integrity : Option String := none
  referrerPolicy : Option ReferrerPolicy := none
  fetchPriority : Option FetchPriority := none
  nonce : Option String := none
  deriving DecidableEq, Repr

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
  nonce : Option String := none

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
  | classicScript (script : ClassicScript)
  | link (link : Link)
  | base (base : Base)
  | dataScript (script : DataScript)
  | html (content : Html Empty)

structure Mount where
  element : Html.ElementName := ⟨.html, "div"⟩
  id : String
  attributes : List Html.Attribute := []
  children : List (Html Empty) := []

inductive BodyItem where
  | html (content : Html Empty)
  | mount (root : Mount)
  | moduleScript (script : ModuleScript)
  | classicScript (script : ClassicScript)
  | hydrated (identity : Identity) (view : Html Unit) (envelope : Codec.Value)
      (attributes : List Html.Attribute := [])
  | entry

inductive Content (m : Type → Type) (effects : EffectSig := .empty) where
  | item (value : BodyItem)
  | group (children : List (Content m effects))
  | element (name : Html.ElementName) (attributes : List Html.Attribute)
      (properties : List Html.Property) (children : List (Content m effects))
  | sequence (items : List (m (Except Diagnostic BodyItem)))
  | deferred (key : String) (placeholder : Content m effects)
      (load : Web.Task effects (Content m effects)) (failed : Diagnostic → Content m effects)
  | failure (error : Diagnostic)

def Content.html (view : Html Empty) : Content m effects := .item (.html view)

def Content.tag (name : String) (attributes : List Html.Attribute) (children : List (Content m effects)) :
    Content m effects := .element ⟨.html, name⟩ attributes [] children

end Document

structure DocumentHead where
  language : String := "en"
  htmlAttributes : List Html.Attribute := []
  title : String
  metadata : List Document.Metadata := []
  head : List Document.HeadItem := []
  bodyAttributes : List Html.Attribute := []
  entryScript : Document.ScriptOptions := {}

structure Document extends DocumentHead where
  body : List Document.BodyItem

namespace Document

def withScriptNonce (page : Web.Render.Document) (nonce : String) : Web.Render.Document := {
  page with
  entryScript := { page.entryScript with nonce := some nonce }
  head := page.head.map fun item => match item with
    | .moduleScript script => .moduleScript { script with nonce := some nonce }
    | .classicScript script => .classicScript { script with nonce := some nonce }
    | .dataScript script => .dataScript { script with nonce := some nonce }
    | item => item
  body := page.body.map fun item => match item with
    | .moduleScript script => .moduleScript { script with nonce := some nonce }
    | .classicScript script => .classicScript { script with nonce := some nonce }
    | item => item
}

private def issue (code : String) : Diagnostic := ⟨code, [], none⟩

private def noNull (value : String) : Bool := !value.toList.contains (Char.ofNat 0)

private def validUrl (value : String) : Bool :=
  !value.isEmpty && noNull value && Html.allowsUrlScheme value (runtimeUrls := false)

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

private def optionalAttribute (name : String) : Option String → String
  | none => ""
  | some value => " " ++ name ++ "=\"" ++ escapeAttribute value ++ "\""

private def renderScriptOptions (options : ScriptOptions) : Except Diagnostic String := do
  if options.integrity.any (fun value => value.isEmpty || !noNull value) ||
      options.nonce.any (fun value => value.isEmpty || !noNull value) then
    throw (issue "document-script")
  return (if options.asynchronous then " async" else "") ++
    optionalAttribute "crossorigin" (options.crossOrigin.map CrossOrigin.render) ++
    optionalAttribute "integrity" options.integrity ++
    optionalAttribute "referrerpolicy" (options.referrerPolicy.map ReferrerPolicy.render) ++
    optionalAttribute "fetchpriority" (options.fetchPriority.map FetchPriority.render) ++
    optionalAttribute "nonce" options.nonce

private def renderModuleScript (script : ModuleScript) : Except Diagnostic String := do
  if !validUrl script.source then throw (issue "document-script")
  let attributes ← renderScriptOptions {
    asynchronous := script.asynchronous
    crossOrigin := script.crossOrigin
    integrity := script.integrity
    referrerPolicy := script.referrerPolicy
    fetchPriority := script.fetchPriority
    nonce := script.nonce
  }
  return "<script type=\"module\" src=\"" ++ escapeAttribute script.source ++ "\"" ++
    attributes ++ "></script>"

private def renderClassicScript (script : ClassicScript) : Except Diagnostic String := do
  if !validUrl script.source then throw (issue "document-script")
  let attributes ← renderScriptOptions {
    asynchronous := script.asynchronous
    crossOrigin := script.crossOrigin
    integrity := script.integrity
    referrerPolicy := script.referrerPolicy
    fetchPriority := script.fetchPriority
    nonce := script.nonce
  }
  return "<script src=\"" ++ escapeAttribute script.source ++ "\"" ++ attributes ++
    (if script.deferred then " defer" else "") ++ "></script>"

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

private def renderLink (link : Link) : Except Diagnostic String := do
  if link.relations.isEmpty || !validUrl link.href ||
      link.media.any (!noNull ·) || link.mimeType.any (!htmlToken ·) ||
      link.sizes.any (!htmlToken ·) || link.integrity.any (!noNull ·) then
    throw (issue "document-link")
  let relations ← link.relations.mapM LinkRelation.render
  if relations.eraseDups.length != relations.length then throw (issue "document-link")
  if relations.contains "preload" && link.destination.isNone then throw (issue "document-link")
  return "<link rel=\"" ++ escapeAttribute (String.intercalate " " relations) ++ "\" href=\"" ++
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
  if script.nonce.any (fun value => value.isEmpty || !noNull value) then throw (issue "document-data-script")
  if script.kind != .jsonLd then
    let .object _ := script.value | throw (issue "document-data-script")
  let type := match script.kind with
    | .jsonLd => "application/ld+json"
    | .importMap => "importmap"
    | .speculationRules => "speculationrules"
  let value ← match Codec.serialize script.value script.limits true with
    | .ok value => pure value
    | .error _ => throw (issue "document-data-script")
  return "<script type=\"" ++ escapeAttribute type ++ "\"" ++ optionalAttribute "nonce" script.nonce ++
    ">" ++ value ++ "</script>"

private def headHtmlAllowedCore (fuel : Nat) (content : Html Empty) : Bool :=
  match fuel with
  | 0 => false
  | fuel + 1 => match content with
      | .element name _ _ _ _ =>
          name.space == .html && ["link", "meta", "style", "template", "noscript"].contains name.localName
      | .fragment children => children.all (headHtmlAllowedCore fuel)
      | .keyed _ children => children.all fun child => headHtmlAllowedCore fuel child.2
      | .conditional _ _ whenTrue whenFalse =>
          headHtmlAllowedCore fuel whenTrue && headHtmlAllowedCore fuel whenFalse
      | .located _ content => headHtmlAllowedCore fuel content
      | _ => false

private def headHtmlAllowed (content : Html Empty) : Bool :=
  headHtmlAllowedCore 128 content

private def renderHead (options : Options) : HeadItem → Except Diagnostic String
  | .styles => pure stylesSlot
  | .stylesheet source media => do
      renderLink { relations := [.stylesheet], href := source, media }
  | .modulePreload source => renderLink { relations := [.modulePreload], href := source }
  | .moduleScript script => renderModuleScript script
  | .classicScript script => renderClassicScript script
  | .link link => renderLink link
  | .base base => renderBase base
  | .dataScript script => renderDataScript script
  | .html content => do
      unless headHtmlAllowed content do throw (issue "document-head-html")
      staticHtml content options { parent := ⟨.html, "head"⟩, ancestors := ["html"] }

private def checked [Monad m] [MonadExceptOf Diagnostic m] (value : Except Diagnostic α) : m α :=
  match value with | .ok value => pure value | .error error => throw error

def BodyItem.writeTo [Monad m] [MonadExceptOf Diagnostic m] (options : Options)
    (entryScript : ScriptOptions) (emit : String → m Unit) (context : Context) : BodyItem → m Unit
  | .html content => do
      let content ← checked <| staticHtmlChunks content options context
      content.writeTo emit
  | .mount root => do
      if root.element.space != .html || root.id.isEmpty ||
          root.id.toList.any (fun character => character.toNat ≤ 32 || character.toNat == 127) ||
          voidElements.contains root.element.localName then
        throw (issue "document-mount")
      let content ← checked <| staticHtmlChunks (.element root.element
        (.text ⟨none, "id"⟩ (some root.id) :: root.attributes) [] [] root.children)
        options context
      content.writeTo emit
  | .moduleScript script => do emit (← checked (renderModuleScript script))
  | .classicScript script => do emit (← checked (renderClassicScript script))
  | .hydrated identity view envelope attributes => do
      if attributes.any (fun attr => match attr with
          | .text name _ | .boolean name _ =>
            ["id", "data-web-root", "data-web-build", "data-web-abi", "data-web-protocol",
             "data-web-schema", "data-web-template", "data-web-view"].contains name.localName) then
        throw (issue "document-hydration-attributes")
      let _ ← checked <| staticHtmlChunks (Msg := Empty) (.element ⟨.html, "div"⟩ [] [] [] []) options context
      let extra ← checked <| staticAttributes ⟨.html, "div"⟩ attributes context
      let content ← checked <| htmlChunks view options {
        parent := ⟨.html, "div"⟩
        ancestors := context.parent.localName :: context.ancestors
        path := context.path
      }
      let data ← checked <| match Codec.serialize envelope {} true with
        | .ok value => pure value
        | .error _ => throw (issue "document-hydration")
      emit ("<div" ++ rootAttributes identity ++ extra ++ ">")
      content.writeTo emit
      emit ("</div><script type=\"application/json\" data-web-envelope=\"" ++
        escapeAttribute identity.root ++ "\">" ++ data ++ "</script><!--web:hydrated:ready-->")
  | .entry => do
      let attributes ← checked <| renderScriptOptions entryScript
      emit ("<script type=\"module\" src=\"" ++ escapeAttribute entrySlot ++ "\"" ++ attributes ++ "></script>")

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

structure Stream (m : Type → Type) (effects : EffectSig := .empty) extends DocumentHead where
  body : Content m effects
  interpreter : Option ((op : effects.Operation) → m (effects.Outcome op)) := none

def defer [Monad m] (page : Web.Render.Document) : Stream m :=
  { toDocumentHead := page.toDocumentHead, body := .sequence (page.body.map (fun item => pure (.ok item))) }

structure Prepared (m : Type → Type) (effects : EffectSig := .empty) where
  opening : String
  body : Content m effects
  options : Options
  entryScript : ScriptOptions
  interpreter : Option ((op : effects.Operation) → m (effects.Outcome op)) := none
  private template : Bool

private def prepareCore (page : DocumentHead) (body : Content m effects)
    (options : Options) (template : Bool)
    (interpreter : Option ((op : effects.Operation) → m (effects.Outcome op)) := none) :
    Except Diagnostic (Prepared m effects) := do
  if !validLanguage page.language then throw (issue "document-language")
  if page.title.isEmpty || !noNull page.title then throw (issue "document-title")
  if (page.head.filter fun item => match item with | .base _ => true | _ => false).length > 1 then
    throw (issue "document-base")
  if !template && page.head.any (fun item => match item with | .styles => true | _ => false) then
    throw (issue "document-unresolved-slot")
  let metadata ← page.metadata.mapM renderMetadata
  let head ← page.head.mapM (renderHead options)
  let htmlAttributes ← staticAttributes ⟨.html, "html"⟩
    (.text ⟨none, "lang"⟩ (some page.language) :: page.htmlAttributes)
    { parent := ⟨.html, "html"⟩ }
  let bodyAttributes ← staticAttributes ⟨.html, "body"⟩ page.bodyAttributes
    { parent := ⟨.html, "html"⟩, ancestors := ["html"] }
  let opening := "<!doctype html>\n<html" ++ htmlAttributes ++ "><head>" ++
    "<meta charset=\"utf-8\">" ++ String.join metadata ++ "<title>" ++
    escapeText page.title ++ "</title>" ++ String.join head ++ "</head><body" ++ bodyAttributes ++ ">"
  if opening.utf8ByteSize > options.maxBytes then throw (issue "byte-limit")
  if !template && (opening.contains stylesSlot || opening.contains entrySlot) then
    throw (issue "document-reserved-slot")
  return ⟨opening, body, options, page.entryScript, interpreter, template⟩

def Stream.prepare (page : Stream m effects) (options : Options := {}) : Except Diagnostic (Prepared m effects) :=
  prepareCore page.toDocumentHead page.body options false page.interpreter

def Content.containerParts (name : Html.ElementName) (attributes : List Html.Attribute)
    (properties : List Html.Property) (options : Options) (context : Context) :
    Except Diagnostic (String × String × Context) := do
  if name.space == .html && (voidElements.contains name.localName || textElements.contains name.localName ||
      ["script", "plaintext", "template"].contains name.localName) then
    throw ⟨"document-stream-container", context.path, context.source⟩
  if name.space == .html && name.localName == "select" && properties.any (fun property =>
      match property with | .value _ => true | _ => false) then
    throw ⟨"document-stream-container", context.path, context.source⟩
  let empty ← staticHtml (Msg := Empty) (.element name attributes properties [] []) options context
  let closing := "</" ++ name.localName ++ ">"
  unless empty.endsWith closing do throw ⟨"document-stream-container", context.path, context.source⟩
  let opening := (empty.dropEnd closing.length).toString ++
    (if name.space == .html && name.localName == "pre" then "\n" else "")
  return (opening, closing, {
    parent := name, ancestors := context.parent.localName :: context.ancestors,
    path := context.path, source := context.source })

def Content.runTask [Monad m] [MonadExceptOf Diagnostic m]
    (interpreter : Option ((op : effects.Operation) → m (effects.Outcome op)))
    (fuel : Nat) (task : Web.Task effects α) : m α := do
  match task with
  | .pure value => return value
  | .request op next =>
      match fuel with
      | 0 => throw (issue "document-stream-operations")
      | fuel + 1 =>
          let some interpret := interpreter | throw (issue "document-stream-interpreter")
          Content.runTask interpreter fuel (next (← interpret op))

private def writeContent [Monad m] [MonadExceptOf Diagnostic m] (options : Options)
    (entryScript : ScriptOptions) (template : Bool) (emit : String → m Unit)
    (interpreter : Option ((op : effects.Operation) → m (effects.Outcome op))) (fuel : Nat) (context : Context) (content : Content m effects) : m Unit := do
  match fuel with
  | 0 => throw ⟨"depth-limit", context.path, context.source⟩
  | fuel + 1 =>
      match content with
      | .failure error => throw error
      | .item item =>
          if !template then
            match item with | .entry => throw (issue "document-unresolved-slot") | _ => pure ()
          item.writeTo options entryScript emit context
      | .sequence items =>
          for pending in items do
            let item ← checked (← pending)
            writeContent options entryScript template emit interpreter fuel context (.item item)
      | .group children =>
          for child in children do writeContent options entryScript template emit interpreter fuel context child
      | .element name attributes properties children =>
          let (opening, closing, childContext) ← checked <| Content.containerParts name attributes properties options context
          emit opening
          for child in children do writeContent options entryScript template emit interpreter fuel childContext child
          emit closing
      | .deferred _ _ load failed =>
          let content ← try Content.runTask interpreter options.maxDepth load catch error => pure (failed error)
          writeContent options entryScript template emit interpreter fuel context content

def Prepared.writeTo [Monad m] (page : Prepared m effects) (emit : String → m Unit) : m (Except Diagnostic Unit) :=
  ExceptT.run <| StateT.run' (s := 0) do
    let write : String → StateT Nat (ExceptT Diagnostic m) Unit := fun part => do
      let bytes := (← get) + part.utf8ByteSize
      if bytes > page.options.maxBytes then throw (issue "byte-limit")
      if !page.template && (part.contains stylesSlot || part.contains entrySlot) then
        throw (issue "document-reserved-slot")
      set bytes
      liftM (emit part)
    write page.opening
    let rec liftContent (fuel : Nat) (content : Content m effects) : Content (StateT Nat (ExceptT Diagnostic m)) effects :=
      match fuel with
      | 0 => .failure (issue "depth-limit")
      | fuel + 1 => match content with
        | .item item => .item item
        | .failure error => .failure error
        | .group children => .group (children.map (liftContent fuel))
        | .element name attributes properties children => .element name attributes properties (children.map (liftContent fuel))
        | .sequence items => .sequence (items.map fun item => liftM item)
        | .deferred key placeholder load failed => .deferred key (liftContent fuel placeholder)
          (load.bind fun content => .pure (liftContent fuel content)) (fun error => liftContent fuel (failed error))
    writeContent page.options page.entryScript page.template write
      (page.interpreter.map fun handle op => liftM (handle op)) page.options.maxDepth
      { parent := ⟨.html, "body"⟩, ancestors := ["html"] } (liftContent page.options.maxDepth page.body)
    write "</body></html>\n"

def Stream.writeTo [Monad m] (page : Stream m effects) (emit : String → m Unit) (options : Options := {}) :
    m (Except Diagnostic Unit) := do
  match page.prepare options with
  | .error error => return .error error
  | .ok prepared => prepared.writeTo emit

private def renderDocument (page : Web.Render.Document) (options : Options) : Except Diagnostic String := do
  let prepared ← prepareCore page.toDocumentHead (m := StateM (Array String)) (effects := .empty) (.sequence (page.body.map (fun item => pure (.ok item)))) options true
  let (result, parts) := (prepared.writeTo (fun part => modify (·.push part))).run #[]
  result.map fun _ => String.join parts.toList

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
  let roots := page.body.filterMap fun item => match item with
    | .mount root => some root.id | .hydrated identity _ _ _ => some identity.root | _ => none
  if roots.isEmpty then throw (issue "document-mount-slot")
  if (Html.firstDuplicate roots).isSome then throw (issue "document-root-id")
  if (page.body.filter fun item => match item with | .entry => true | _ => false).length != 1 then
    throw (issue "document-entry-slot")
  let output ← renderDocument page options
  if (output.splitOn stylesSlot).length != 2 || (output.splitOn entrySlot).length != 2 then
    throw (issue "document-reserved-slot")
  return output

end Document

end Web.Render
