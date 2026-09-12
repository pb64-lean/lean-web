import Server.Native.Handler

namespace Web.Server.Native

structure PublicFile where
  route : String
  file : System.FilePath
  contentType : String

structure PublicFiles where
  private entries : List (String × Response)

namespace PublicFiles

private def readBounded (path : System.FilePath) (limit : Nat) : IO ByteArray :=
  IO.FS.withFile path .read fun handle => do
    let mut bytes := ByteArray.empty
    while bytes.size ≤ limit do
      let chunk ← handle.read (min 8192 (limit + 1 - bytes.size)).toUSize
      if chunk.isEmpty then return bytes
      bytes := bytes ++ chunk
    throw <| IO.userError "WEB_PUBLIC_FILE_LIMIT"

-- Only manifest entries are copied at startup; request paths never become filesystem paths.
def load (directory : System.FilePath) (manifest : List PublicFile) (limits : Limits := {})
    (totalBytes : Nat := 67108864) : IO PublicFiles := do
  let root ← IO.FS.realPath directory
  unless ← root.isDir do throw <| IO.userError "WEB_PUBLIC_DIRECTORY"
  let mut entries := []
  let mut remaining := totalBytes
  for entry in manifest do
    unless entry.file.isRelative && !(entry.file.components.contains "..") do
      throw <| IO.userError "WEB_PUBLIC_FILE_PATH"
    let path ← IO.FS.realPath (root / entry.file)
    unless root.components.isPrefixOf path.components && path != root && (← path.metadata).type == .file do
      throw <| IO.userError "WEB_PUBLIC_FILE_PATH"
    let .ok target := Route.Target.parse entry.route limits.target | throw <| IO.userError "WEB_PUBLIC_ROUTE"
    unless target.print == entry.route && target.query.isEmpty && !(entries.any (·.1 == entry.route)) do
      throw <| IO.userError "WEB_PUBLIC_ROUTE"
    let body ← readBounded path (min limits.responseBytes remaining)
    remaining := remaining - body.size
    let response : Response := { headers := [("content-type", entry.contentType)], body }
    let .ok response := response.validate limits | throw <| IO.userError "WEB_PUBLIC_RESPONSE"
    entries := entries ++ [(entry.route, response)]
  return ⟨entries⟩

def respond (files : PublicFiles) (request : Request) : Option Response :=
  if request.method != "GET" && request.method != "HEAD" then none
  else (files.entries.find? (·.1 == ({ request.target with query := [] } : Route.Target).print)).map Prod.snd

end PublicFiles
end Web.Server.Native
