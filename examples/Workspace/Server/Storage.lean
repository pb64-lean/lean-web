import Workspace.Model
import ProcessGuard.Posix
import Std.Sync.Mutex

namespace Web.Examples.Workspace.Server

open ProcessGuard.Posix

private def checked (operation : String) (result : SysResult α) : IO α :=
  match result with
  | .ok value => pure value
  | .error error => throw <| IO.userError (operation ++ ": " ++ strerror error)

private def outsidePublic (publicRoots : List System.FilePath) (path : System.FilePath) : IO Unit := do
  if publicRoots.any (fun root => root.components.isPrefixOf path.components) then
    throw <| IO.userError "Workspace data must be outside the public directory"

private def replaceFile (directory : Fd) (name contents : String) : IO Unit := do
  let random ← checked "Create temporary name" (← secureRandomBytes 16)
  let temporary := ".workspace-" ++ String.intercalate "-" (random.data.toList.map (toString ·)) ++ ".tmp"
  let file ← checked "Create workspace file" (← openPrivateOutputAt directory temporary)
  let owned ← IO.mkRef (some file)
  let replaced ← IO.mkRef false
  try
    checked "Write workspace file" (← writeAll file contents.toUTF8)
    checked "Flush workspace file" (← fsync file)
    owned.set none
    checked "Close workspace file" (← close file)
    checked "Replace workspace file" (← renameAt directory temporary directory name)
    replaced.set true
  finally
    if let some file ← owned.get then discard <| close file
    unless ← replaced.get do discard <| unlinkAt directory temporary

private def readFile (file : Fd) : IO String := do
  let mut bytes := ByteArray.empty
  while bytes.size ≤ workspaceLimits.maxBytes do
    let chunk ← checked "Read workspace file"
      (← read file (min 8192 (workspaceLimits.maxBytes + 1 - bytes.size)).toUInt32)
    if chunk.isEmpty then
      let some text := String.fromUTF8? bytes | throw <| IO.userError "Workspace data must be UTF-8"
      return text
    bytes := bytes ++ chunk
  throw <| IO.userError "Workspace data exceeds its size limit"

private structure StorageState where
  workspace : Workspace
  closed : Bool := false

structure Storage where
  path : System.FilePath
  private directory : Fd
  private name : String
  private state : Std.Mutex StorageState

namespace Storage

def create (requested : System.FilePath) (publicRoots : List System.FilePath) : IO Storage := do
  let currentDirectory ← IO.currentDir
  let requested := if requested.isAbsolute then requested else currentDirectory / requested
  outsidePublic publicRoots requested.normalize
  let some parent := requested.parent | throw <| IO.userError "Expected workspace data file"
  let some name := requested.fileName | throw <| IO.userError "Expected workspace data file"
  IO.FS.createDirAll parent
  let parent ← IO.FS.realPath parent
  let path := parent / name
  outsidePublic publicRoots path
  let (directory, _) ← checked "Open workspace directory" (← openDirectoryWithIdentity parent.toString)
  try
    let workspace ← match ← openBoundedRegularInputPathFollowAllowEmpty path.toString workspaceLimits.maxBytes.toUInt64 with
      | .ok (file, _, _) => do
        let text ← try
            outsidePublic publicRoots (← IO.FS.realPath path)
            readFile file
          finally discard <| close file
        match decodeWorkspace text with
        | .ok workspace => pure workspace
        | .error error => throw <| IO.userError ("Invalid workspace data: " ++ error)
      | .error error =>
        if error == Errno.notFound then
          match encodeWorkspace seed with
          | .error error => throw <| IO.userError error
          | .ok text => replaceFile directory name text; pure seed
        else throw <| IO.userError ("Invalid workspace data file: " ++ strerror error)
    return { path, directory, name, state := ← Std.Mutex.new ⟨workspace, false⟩ }
  catch error =>
    discard <| close directory
    throw error

def snapshot (storage : Storage) : IO String := storage.state.atomically do
  let state ← get
  if state.closed then throw <| IO.userError "Workspace storage is closed"
  match encodeWorkspace state.workspace with
  | .ok text => pure text
  | .error error => throw <| IO.userError error

def apply (storage : Storage) (request : String) (check : IO Unit := pure ()) : IO (Except String String) := storage.state.atomically do
  check
  let state ← get
  if state.closed then throw <| IO.userError "Workspace storage is closed"
  match applyCommand state.workspace request with
  | .error error => return .error error
  | .ok workspace =>
    match encodeWorkspace workspace with
    | .error error => return .error error
    | .ok text =>
      replaceFile storage.directory storage.name text
      set { state with workspace }
      return .ok text

def close (storage : Storage) : IO Unit := storage.state.atomically do
  let state ← get
  unless state.closed do
    set { state with closed := true }
    checked "Close workspace directory" (← ProcessGuard.Posix.close storage.directory)

end Storage
end Web.Examples.Workspace.Server
