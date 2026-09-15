import Server.Native.Handler
import ProcessGuard.Posix

namespace Web.Server.Native

open Std Async

structure PublicFile where
  route : String
  file : System.FilePath
  contentType : String
  etag : Option String := none
  bytes : Option Nat := none

namespace FileBody

private def close (descriptor : ProcessGuard.Posix.Fd) : IO Unit := do
  discard <| ProcessGuard.Posix.close descriptor

private def changed : IO α :=
  throw <| IO.userError "WEB_PUBLIC_FILE_CHANGED"

private def closeThenFail (descriptor : ProcessGuard.Posix.Fd) : IO α := do
  close descriptor
  changed

private def producer (descriptor : ProcessGuard.Posix.Fd) (length : Nat)
    (stream : Http.Body.Stream) : Async Unit := do
  try
    let mut remaining := length
    while remaining > 0 do
      let maximum := UInt32.ofNat (min remaining 65536)
      let bytes ← match ← ProcessGuard.Posix.read descriptor maximum with
        | .ok bytes => pure bytes
        | .error _ => changed
      if bytes.isEmpty || bytes.size > remaining then changed
      remaining := remaining - bytes.size
      stream.send (Http.Chunk.ofByteArray bytes)
  finally
    close descriptor

def create (descriptor : ProcessGuard.Posix.Fd) (start length : Nat) : Async Http.Body.Any := do
  match ← ProcessGuard.Posix.seekAbsolute descriptor (UInt64.ofNat start) with
  | .error _ => closeThenFail descriptor
  | .ok () =>
    let stream ← Http.Body.stream (producer descriptor length)
    stream.setKnownSize (some (.fixed length))
    return Http.Body.Any.ofBody stream

end FileBody

private structure PublicEntry where
  route : String
  path : System.FilePath
  contentType : String
  size : Nat
  identity : ProcessGuard.Posix.FileIdentity
  modifiedNanos : UInt64
  changedNanos : UInt64
  etag : String

structure PublicFiles where
  private entries : List PublicEntry

namespace PublicFiles

private def validEtag (value : String) : Bool :=
  !value.isEmpty && value.toList.all fun character =>
    character.toNat ≥ 33 && character.toNat ≤ 126 && character != '"' && character != '\\'

private def weakEtag (size : Nat) (modifiedNanos : UInt64) : String :=
  "W/\"" ++ toString size ++ "-" ++ toString modifiedNanos ++ "\""

private def strongEtag (value : String) : String := "\"" ++ value ++ "\""

def load (directory : System.FilePath) (manifest : List PublicFile) (limits : Limits := {})
    (totalBytes : Nat := 67108864) : IO PublicFiles := do
  let root ← IO.FS.realPath directory
  unless ← root.isDir do throw <| IO.userError "WEB_PUBLIC_DIRECTORY"
  let mut entries : List PublicEntry := []
  let mut remaining := totalBytes
  for entry in manifest do
    unless entry.file.isRelative && !(entry.file.components.contains "..") do
      throw <| IO.userError "WEB_PUBLIC_FILE_PATH"
    let path ← IO.FS.realPath (root / entry.file)
    unless root.components.isPrefixOf path.components && path != root do
      throw <| IO.userError "WEB_PUBLIC_FILE_PATH"
    let .ok target := Route.Target.parse entry.route limits.target | throw <| IO.userError "WEB_PUBLIC_ROUTE"
    unless target.print == entry.route && target.query.isEmpty && !(entries.any (·.route == entry.route)) do
      throw <| IO.userError "WEB_PUBLIC_ROUTE"
    let stat ← match ← ProcessGuard.Posix.statPathFollow path.toString with
      | .ok stat => pure stat
      | .error _ => throw <| IO.userError "WEB_PUBLIC_FILE_PATH"
    unless stat.isRegularFile do
      throw <| IO.userError "WEB_PUBLIC_FILE_PATH"
    let size := stat.sizeBits.toNat
    unless size ≤ limits.responseBytes && size ≤ remaining && entry.bytes.all (· == size) do
      throw <| IO.userError "WEB_PUBLIC_FILE_LIMIT"
    let etag ← match entry.etag with
      | none => pure (weakEtag size stat.modifiedNanos)
      | some value =>
        unless validEtag value do throw <| IO.userError "WEB_PUBLIC_ETAG"
        pure (strongEtag value)
    let response : Response := {
      headers := [("content-type", entry.contentType), ("accept-ranges", "bytes"), ("etag", etag)] }
    unless response.validate limits |>.isOk do throw <| IO.userError "WEB_PUBLIC_RESPONSE"
    remaining := remaining - size
    entries := entries ++ [{
      route := entry.route
      path := path
      contentType := entry.contentType
      size := size
      identity := stat.identity
      modifiedNanos := stat.modifiedNanos
      changedNanos := stat.changedNanos
      etag := etag
    }]
  return ⟨entries⟩

private def openCurrent (entry : PublicEntry) : IO ProcessGuard.Posix.Fd := do
  let maximum := UInt64.ofNat (max 1 entry.size)
  let (descriptor, size, identity) ←
    match ← ProcessGuard.Posix.openBoundedRegularInputPathFollowAllowEmpty
        entry.path.toString maximum with
    | .ok opened => pure opened
    | .error _ => throw <| IO.userError "WEB_PUBLIC_FILE_CHANGED"
  let current ← match ← ProcessGuard.Posix.statDescriptor descriptor with
    | .ok stat => pure stat
    | .error _ => FileBody.closeThenFail descriptor
  unless size.toNat == entry.size && identity == entry.identity &&
      current.identity == identity && current.isRegularFile && current.sizeBits == size &&
      current.modifiedNanos == entry.modifiedNanos && current.changedNanos == entry.changedNanos do
    FileBody.closeThenFail descriptor
  return descriptor

private def weakTag (value : String) : String :=
  let value := value.trimAscii.toString
  if value.startsWith "W/" then String.ofList (value.toList.drop 2) else value

private structure TagSplit where
  quoted : Bool := false
  current : List Char := []
  members : List String := []

private def tagMembers (value : String) : List String :=
  let state := value.toList.foldl (init := ({} : TagSplit)) fun state character =>
    if character == '"' then
      { state with quoted := !state.quoted, current := character :: state.current }
    else if character == ',' && !state.quoted then
      { state with current := [], members := String.ofList state.current.reverse :: state.members }
    else
      { state with current := character :: state.current }
  (String.ofList state.current.reverse :: state.members).reverse

private def notModified (headers : Headers) (etag : String) : Bool :=
  (headers.values "if-none-match").any fun value =>
    (tagMembers value).any fun candidate =>
      candidate.trimAscii.toString == "*" || weakTag candidate == weakTag etag

private def permitsRange (headers : Headers) (etag : String) : Bool :=
  match headers.values "if-range" with
  | [] => true
  | [value] => !etag.startsWith "W/" && value.trimAscii.toString == etag
  | _ => false

private inductive ByteRange where
  | ignore
  | unsatisfiable
  | selected (start length : Nat)

private def parseRange (value : String) (size : Nat) : ByteRange :=
  let value := value.trimAscii.toString
  if !value.startsWith "bytes=" then .ignore
  else
    let specification := String.ofList (value.toList.drop 6)
    if specification.contains "," then .ignore
    else
      match specification.splitOn "-" with
      | [first, last] =>
        if first.isEmpty then
          match last.toNat? with
          | some suffix =>
            if suffix == 0 || size == 0 then .unsatisfiable
            else .selected (size - min size suffix) (min size suffix)
          | none => .ignore
        else
          match first.toNat?, if last.isEmpty then some (size - 1) else last.toNat? with
          | some start, some finish =>
            if size == 0 || start ≥ size || start > finish then .unsatisfiable
            else .selected start (min finish (size - 1) - start + 1)
          | _, _ => .ignore
      | _ => .ignore

private def headers (entry : PublicEntry) : Headers :=
  [("content-type", entry.contentType), ("accept-ranges", "bytes"), ("etag", entry.etag)]

private def fileReply (descriptor : ProcessGuard.Posix.Fd) (entry : PublicEntry)
    (status : Nat) (start length : Nat)
    (extra : Headers := []) : Async Reply := do
  return {
    response := { status, headers := headers entry ++ extra }
    stream := some (← FileBody.create descriptor start length)
  }

def respond (files : PublicFiles) (request : Request) : Async (Option Reply) := do
  if request.method != "GET" && request.method != "HEAD" then return none
  let path := ({ request.target with query := [] } : Route.Target).print
  let some entry := files.entries.find? (·.route == path) | return none
  let descriptor ← openCurrent entry
  if notModified request.headers entry.etag then
    FileBody.close descriptor
    return some (.full { status := 304, headers := headers entry })
  let range := if request.method != "GET" then ByteRange.ignore else
    match request.headers.values "range" with
    | [] => .ignore
    | [value] => if permitsRange request.headers entry.etag then parseRange value entry.size else .ignore
    | _ => .ignore
  match range with
  | .ignore => return some (← fileReply descriptor entry 200 0 entry.size)
  | .unsatisfiable =>
    FileBody.close descriptor
    return some (.full {
      status := 416
      headers := headers entry ++ [("content-range", "bytes */" ++ toString entry.size)]
    })
  | .selected start length => return some (← fileReply descriptor entry 206 start length [
      ("content-range", "bytes " ++ toString start ++ "-" ++ toString (start + length - 1) ++
        "/" ++ toString entry.size)
    ])

end PublicFiles
end Web.Server.Native
