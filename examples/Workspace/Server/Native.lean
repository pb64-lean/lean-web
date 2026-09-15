import Workspace.Server.Storage
import Server.Native.Server
import Server.Native.Site
import Codec.Serialize

namespace Web.Examples.Workspace.Server

open Web.Server Web.Server.Native Std Async

def limits : Limits := { requestBytes := 65536, responseBytes := 8388608, timeoutMs := 10000 }

private def json (status : Nat) (body : String) (headers : Headers := []) : Reply := .full {
  status, headers := [("content-type", "application/json; charset=utf-8"), ("cache-control", "no-store")] ++ headers,
  body := body.toUTF8 }

private def failure (status : Nat) (message : String) (headers : Headers := []) : Reply :=
  json status ((Codec.serialize (.object [("error", .string message)])).toOption.getD "{}") headers

private def sameOrigin (request : Request) : Bool := Id.run do
  let some host := (request.headers.single "host").toOption.join | return false
  let expected := "http://" ++ host.toLower
  if host.contains ',' || (Security.validate ⟨expected, true⟩).toOption.isNone then return false
  match (request.headers.single "origin").toOption with
  | none => return false
  | some (some origin) => return origin == expected
  | some none => return (request.headers.single "sec-fetch-site").toOption != some (some "cross-site")

private def jsonMedia (request : Request) : Bool :=
  match (request.headers.single "content-type").toOption.join with
  | none => false
  | some value =>
    let parts := (value.toLower.splitOn ";").map (·.trimAscii.toString)
    parts == ["application/json"] || parts == ["application/json", "charset=utf-8"]

def handler (storage : Storage) (site : Site) : Handler := fun scope _ request => do
  scope.check
  if request.target.segments != ["api", "workspace"] then
    if ["api", "manifests", "maps", "server"].contains (request.target.segments.headD "") then
      return .ok (failure 404 "Not found")
    return .ok ((← site.respond request).getD (.full { status := 404 }))
  try
    if request.method == "GET" || request.method == "HEAD" then
      return .ok (json 200 (← storage.snapshot))
    if request.method != "POST" then
      return .ok (failure 405 "Method not allowed" [("allow", "GET, HEAD, POST")])
    if !sameOrigin request then return .ok (failure 403 "A same-origin request is required")
    if !jsonMedia request then return .ok (failure 415 "Content-Type must be application/json")
    let some body := String.fromUTF8? request.body | return .ok (failure 400 "Request body must be UTF-8")
    scope.check
    match ← storage.apply body scope.check with
    | .ok value => return .ok (json 200 value)
    | .error error => return .ok (failure (if error.startsWith "conflict:" then 409 else 422) error)
  catch _ => return .ok (failure 500 "Unable to save the workspace")

structure Running where
  server : RunningServer
  storage : Storage

def start (siteDirectory dataFile : System.FilePath) (address : Net.SocketAddress) : IO Running := do
  let site ← Site.load siteDirectory { limits }
  let root ← Site.resolveDirectory siteDirectory
  let storage ← Storage.create dataFile [← IO.FS.realPath (root / "public"), ← IO.FS.realPath (siteDirectory / "public")]
  try
    let server ← (serve address (handler storage site) { limits, security := ⟨"http://localhost", true⟩ }).block
    return ⟨server, storage⟩
  catch error => storage.close; throw error

def Running.close (running : Running) : IO Unit := do
  running.server.stopAndWait.block
  running.storage.close

end Web.Examples.Workspace.Server
