import Server.Native.Static
import Codec.Model
import Render.Page

namespace Web.Server.Native

open Std Async

structure SiteOptions where
  limits : Limits := {}
  manifest : Codec.Limits := { maxBytes := 1048576, maxCollection := 4096 }
  maxAssets : Nat := 4096
  totalBytes : Nat := 67108864

private structure SiteAsset where
  path : String
  sha256 : String
  bytes : Nat
  immutable : Bool

private structure SitePage where
  path : String
  file : String

structure Site where
  private files : PublicFiles
  private assets : List SiteAsset
  private pages : List SitePage
  private spa : Bool
  private exclusions : List String
  private methods : List String
  entry : Option String
  bootstrap : Option String
  css : List String
  lazyChunks : List String
  workers : List (String × String)

namespace Site

private def invalid (reason : String) : Except Codec.Error α :=
  .error { kind := .invalidValue reason }

private def natural : Codec Nat where
  encode value := .number (toString value)
  decode
    | .number text => match text.toNat? with
      | some value => if text == toString value then .ok value else invalid "natural number"
      | none => invalid "natural number"
    | _ => invalid "natural number"

private def assetCodec : Codec SiteAsset where
  encode value := .object [("path", .string value.path), ("sha256", .string value.sha256),
    ("bytes", .number (toString value.bytes)), ("immutable", .bool value.immutable)]
  decode value := do
    let fields ← Codec.objectFields ["path", "sha256", "bytes", "immutable"] value
    let hash ← Codec.requiredField "sha256" Codec.string fields
    unless hash.length == 64 && hash.toList.all (fun char =>
        ('0' ≤ char && char ≤ '9') || ('a' ≤ char && char ≤ 'f')) do
      invalid "SHA-256 text"
    return {
      path := ← Codec.requiredField "path" Codec.string fields
      sha256 := hash
      bytes := ← Codec.requiredField "bytes" natural fields
      immutable := ← Codec.requiredField "immutable" Codec.bool fields
    }

private def pageCodec : Codec SitePage where
  encode value := .object [("path", .string value.path), ("file", .string value.file)]
  decode value := do
    let fields ← Codec.objectFields ["path", "file"] value
    return ⟨← Codec.requiredField "path" Codec.string fields, ← Codec.requiredField "file" Codec.string fields⟩

private def nullableString : Codec (Option String) where
  encode value := value.map Codec.Value.string |>.getD .null
  decode
    | .null => .ok none
    | .string value => .ok (some value)
    | _ => invalid "string or null"

private def workerCodec : Codec (List (String × String)) where
  encode entries := .object (entries.map fun (name, path) => (name, .string path))
  decode value := do
    let entries ← Codec.objectFields [] value true
    entries.mapM fun (name, value) => do
      unless !name.isEmpty && name.length ≤ 64 && name.toList.all (fun char =>
          (char.isAlphanum && char.toNat < 128) || char == '_' || char == '-') do
        invalid "worker name"
      return (name, ← Codec.string.decode value)

private def readBounded (path : System.FilePath) (limit : Nat) : IO ByteArray :=
  IO.FS.withFile path .read fun handle => do
    let mut bytes := ByteArray.empty
    while bytes.size ≤ limit do
      let chunk ← handle.read (min 8192 (limit + 1 - bytes.size)).toUSize
      if chunk.isEmpty then return bytes
      bytes := bytes ++ chunk
    throw <| IO.userError "WEB_SITE_MANIFEST_LIMIT"

private def checked (label : String) (value : Except Codec.Error α) : IO α :=
  match value with
  | .ok result => pure result
  | .error error => throw <| IO.userError ("WEB_SITE_" ++ label ++ ": " ++ reprStr error)

private def readManifest (root : System.FilePath) (name : String) (limits : Codec.Limits) : IO Codec.Value := do
  let path ← IO.FS.realPath (root / "manifests" / name)
  unless root.components.isPrefixOf path.components && path != root && (← path.metadata).type == .file do
    throw <| IO.userError "WEB_SITE_MANIFEST_PATH"
  checked "MANIFEST" (Codec.parseUtf8 (← readBounded path limits.maxBytes) limits)

private def safePart (part : String) : Bool :=
  !part.isEmpty && part != "." && part != ".." &&
    part.toList.all (fun char => char.toNat ≥ 32 && char.toNat != 127 && char != '\\')

private def privateRoot (parts : List String) : Bool :=
  ["api", "manifests", "maps", "server"].contains (parts.headD "")

private def filePath (path : String) : Bool :=
  let parts := path.splitOn "/"
  !privateRoot parts && parts.all safePart

private def assetRoute (path : String) : String :=
  "/" ++ String.intercalate "/" ((path.splitOn "/").map Route.encodeComponent)

private def contentType (path : String) : String :=
  let extension := (path.splitOn ".").getLastD ""
  match extension with
  | "html" => "text/html; charset=utf-8"
  | "mjs" | "js" => "text/javascript; charset=utf-8"
  | "css" => "text/css; charset=utf-8"
  | "json" | "map" => "application/json"
  | "svg" => "image/svg+xml"
  | "png" => "image/png"
  | "jpg" | "jpeg" => "image/jpeg"
  | "gif" => "image/gif"
  | "webp" => "image/webp"
  | "avif" => "image/avif"
  | "woff" => "font/woff"
  | "woff2" => "font/woff2"
  | "wasm" => "application/wasm"
  | _ => "application/octet-stream"

private def requestAt (request : Request) (path : String) : Option Request := do
  let target ← (Route.Target.parse path).toOption
  return { request with target }

private def excluded (exclusions : List String) (path : String) : Bool :=
  exclusions.any fun excludedPath =>
    path == String.ofList (excludedPath.toList.take (excludedPath.length - 1)) || path.startsWith excludedPath

def resolveDirectory (directory : System.FilePath) : IO System.FilePath := do
  let assets ← IO.FS.realPath (directory / "manifests" / "assets.json")
  let some manifests := assets.parent | throw <| IO.userError "WEB_SITE_DIRECTORY"
  let some root := manifests.parent | throw <| IO.userError "WEB_SITE_DIRECTORY"
  unless assets == root / "manifests" / "assets.json" &&
      (← IO.FS.realPath (directory / "manifests" / "routes.json")) == root / "manifests" / "routes.json" do
    throw <| IO.userError "WEB_SITE_MANIFEST_PATH: Static site manifests must come from the same artifact"
  return root

def load (directory : System.FilePath) (options : SiteOptions := {}) : IO Site := do
  let .ok () := options.limits.validate | throw <| IO.userError "WEB_SITE_LIMITS"
  unless options.maxAssets > 0 && options.totalBytes > 0 && options.manifest.maxBytes > 0 do
    throw <| IO.userError "WEB_SITE_LIMITS"
  let root ← resolveDirectory directory
  unless ← root.isDir do throw <| IO.userError "WEB_SITE_DIRECTORY"
  let publicRoot ← IO.FS.realPath (root / "public")
  unless publicRoot == root / "public" && (← publicRoot.isDir) do
    throw <| IO.userError "WEB_SITE_PUBLIC_PATH"
  let assetFields ← checked "ASSETS" <| Codec.objectFields ["entry", "bootstrap", "css", "lazyChunks", "workers", "assets"]
    (← readManifest root "assets.json" options.manifest)
  let entry ← checked "ENTRY" <| Codec.requiredField "entry" nullableString assetFields
  let bootstrap ← match assetFields.find? (·.1 == "bootstrap") with
    | none => pure none
    | some (_, value) => checked "BOOTSTRAP" (nullableString.decode value)
  let css ← checked "CSS" <| Codec.requiredField "css" (Codec.list Codec.string) assetFields
  let lazyChunks ← checked "CHUNKS" <| Codec.requiredField "lazyChunks" (Codec.list Codec.string) assetFields
  let assets ← checked "ASSETS" <| Codec.requiredField "assets" (Codec.list assetCodec) assetFields
  let workers ← match assetFields.find? (·.1 == "workers") with
    | none => pure []
    | some (_, value) => checked "WORKERS" (workerCodec.decode value)
  unless !assets.isEmpty && assets.length ≤ options.maxAssets do throw <| IO.userError "WEB_SITE_ASSET_LIMIT"
  let mut names := []
  let mut total := 0
  for asset in assets do
    unless filePath asset.path && !(names.contains asset.path) do throw <| IO.userError "WEB_SITE_ASSET_PATH"
    unless (← IO.FS.realPath (directory / "public" / asset.path)) == root / "public" / asset.path do
      throw <| IO.userError "WEB_SITE_ASSET_PATH: Static site files must come from the same artifact"
    total := total + asset.bytes
    unless asset.bytes ≤ options.limits.responseBytes && total ≤ options.totalBytes do
      throw <| IO.userError "WEB_SITE_ASSET_LIMIT"
    names := asset.path :: names
  for path in entry.toList ++ bootstrap.toList ++ css ++ lazyChunks do
    unless names.contains path do throw <| IO.userError "WEB_SITE_ASSET_REFERENCE"
  unless css.all (·.endsWith ".css") && (entry.toList ++ bootstrap.toList ++ lazyChunks).all (fun path =>
      path.endsWith ".mjs" || path.endsWith ".js") do throw <| IO.userError "WEB_SITE_ASSET_TYPE"
  unless workers.length ≤ options.maxAssets && workers.all (fun (_, path) => assets.any fun asset =>
      assetRoute asset.path == path && (asset.path.endsWith ".mjs" || asset.path.endsWith ".js")) do
    throw <| IO.userError "WEB_SITE_WORKER_REFERENCE"
  let routeFields ← checked "ROUTES" <| Codec.objectFields ["mode", "pages", "fallback", "exclude", "methods", "accepts"]
    (← readManifest root "routes.json" options.manifest)
  let mode ← checked "MODE" <| Codec.requiredField "mode" Codec.string routeFields
  let fallback ← checked "FALLBACK" <| Codec.requiredField "fallback" nullableString routeFields
  let exclusions ← checked "EXCLUDE" <| Codec.requiredField "exclude" (Codec.list Codec.string) routeFields
  let methods ← checked "METHODS" <| Codec.requiredField "methods" (Codec.list Codec.string) routeFields
  let accepts ← checked "ACCEPTS" <| Codec.requiredField "accepts" Codec.string routeFields
  unless ["spa", "static"].contains mode && accepts == "text/html" && !methods.isEmpty &&
      methods.all (["GET", "HEAD"].contains ·) do throw <| IO.userError "WEB_SITE_ROUTES"
  for excludedPath in exclusions do
    let .ok target := Route.Target.parse excludedPath options.limits.target | throw <| IO.userError "WEB_SITE_EXCLUDE"
    unless target.print == excludedPath && excludedPath != "/" && excludedPath.endsWith "/" && target.query.isEmpty &&
        (target.segments.dropLast).all safePart do throw <| IO.userError "WEB_SITE_EXCLUDE"
  let exclusions := ["/api/", "/assets/", "/manifests/", "/maps/", "/server/"] ++ exclusions
  let pages ← if mode == "static" then do
    unless fallback.isNone do throw <| IO.userError "WEB_SITE_FALLBACK"
    let pages ← checked "PAGES" <| Codec.requiredField "pages" (Codec.list pageCodec) routeFields
    unless !pages.isEmpty && pages.length ≤ options.maxAssets do throw <| IO.userError "WEB_SITE_PAGES"
    let mut seen := []
    for page in pages do
      let .ok target := Route.Target.parse page.path options.limits.target | throw <| IO.userError "WEB_SITE_PAGE_PATH"
      let parts := target.segments.dropLast
      unless target.print == page.path && page.path.endsWith "/" && target.query.isEmpty &&
          parts.all safePart && page.file == String.intercalate "/" (parts ++ ["index.html"]) &&
          names.contains page.file && !(seen.contains page.path) && !(excluded exclusions page.path) do
        throw <| IO.userError "WEB_SITE_PAGE_PATH"
      seen := page.path :: seen
    pure pages
  else do
    unless fallback == some "index.html" && names.contains "index.html" &&
        !(routeFields.any (·.1 == "pages")) do throw <| IO.userError "WEB_SITE_FALLBACK"
    pure []
  let files ← PublicFiles.load publicRoot (assets.map fun asset =>
    { route := assetRoute asset.path, file := ⟨asset.path⟩, contentType := contentType asset.path,
      etag := some asset.sha256, bytes := some asset.bytes }) options.limits options.totalBytes
  return ⟨files, assets, pages, mode == "spa", exclusions, methods, entry, bootstrap, css, lazyChunks, workers⟩

def streamingHead (site : Site) : List Web.Render.Document.HeadItem :=
  (site.css.map fun path => .stylesheet (assetRoute path)) ++
    (match site.bootstrap with
    | some path => [.classicScript {source := assetRoute path}]
    | none => site.entry.toList.map fun path => .moduleScript {source := assetRoute path, asynchronous := true})

private def cached (reply : Reply) (immutable : Bool) : Reply :=
  { reply with response := { reply.response with
      headers := reply.response.headers.filter (fun (name, _) => name.toLower != "cache-control") ++
        [("cache-control", if immutable then "public, max-age=31536000, immutable" else "no-cache")] } }

def assetResponse (site : Site) (request : Request) : Async (Option Reply) := do
  let some reply ← site.files.respond request | return none
  if reply.response.status ≥ 400 then return some reply
  let path := ({ request.target with query := [] } : Route.Target).print
  let some asset := site.assets.find? (fun asset => assetRoute asset.path == path) | return none
  return some (cached reply asset.immutable)

private def acceptsHtml (request : Request) : Bool :=
  (request.headers.values "accept").any fun value => (value.splitOn ",").any fun choice =>
    let parts := choice.splitOn ";" |>.map (·.trimAscii.toString.toLower)
    parts.headD "" == "text/html" && (parts.drop 1).all fun parameter =>
      if parameter.startsWith "q=" then
        let quality := String.ofList (parameter.toList.drop 2)
        quality == "1" || (quality.startsWith "1." && (quality.toList.drop 2).length ≤ 3 &&
          (quality.toList.drop 2).all (· == '0')) ||
          (quality.startsWith "0." && (quality.toList.drop 2).length ≤ 3 &&
            (quality.toList.drop 2).all Char.isDigit && (quality.toList.drop 2).any (· != '0'))
      else true

def respond (site : Site) (request : Request) : Async (Option Reply) := do
  if request.method != "GET" && request.method != "HEAD" then
    return some (.full { status := 405, headers := [("allow", "GET, HEAD"), ("cache-control", "no-cache")] })
  if request.target.segments.any (fun part => part.toList.any (fun char =>
      char == '\\' || char.toNat < 32 || char.toNat == 127)) then
    return some (.full { status := 400, headers := [("cache-control", "no-cache")] })
  let path := ({ request.target with query := [] } : Route.Target).print
  let (rawPath, rawQuery) := Route.splitOnce (if request.rawTarget.isEmpty then request.target.print else request.rawTarget) '?'
  if let some page := site.pages.find? (fun page =>
      page.path == path || page.path == path ++ "/" || assetRoute page.file == path) then
    if rawPath != page.path then
      return some (.full { status := 308, headers := [("location", page.path ++ (rawQuery.map ("?" ++ ·)).getD ""),
        ("cache-control", "no-cache")] })
    let some assetRequest := requestAt request (assetRoute page.file) | return none
    return ← site.assetResponse assetRequest
  if let some response ← site.assetResponse request then return some response
  if site.spa then
    let indexPath := path ++ (if path.endsWith "/" then "" else "/") ++ "index.html"
    if let some indexed := requestAt request indexPath then
      if let some response ← site.assetResponse indexed then return some response
  if site.spa && site.methods.contains request.method && !(excluded site.exclusions path) && acceptsHtml request then
    let some indexRequest := requestAt request "/index.html" | return none
    return ← site.assetResponse indexRequest
  return none

end Site
end Web.Server.Native
