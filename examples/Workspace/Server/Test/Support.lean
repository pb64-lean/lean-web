import Workspace.Model
import HttpLean.Client
import ProcessGuard.Posix
import Std.Async.DNS
import Std.Async.TCP
import Lean.Data.Json

namespace Web.Examples.Workspace.Server.Test

open System Std Async

def expect (label : String) (condition : Bool) : IO Unit :=
  unless condition do throw <| IO.userError label

def equal [BEq α] [Repr α] (label : String) (actual expected : α) : IO Unit :=
  unless actual == expected do
    throw <| IO.userError s!"{label}: expected {repr expected}, got {repr actual}"

def checked [ToString ε] (label : String) (result : Except ε α) : IO α :=
  match result with
  | .ok value => pure value
  | .error error => throw <| IO.userError s!"{label}: {error}"

def json (text : String) : IO Lean.Json := checked "JSON" (Lean.Json.parse text)

def field (value : Lean.Json) (name : String) : IO String :=
  checked name (value.getObjValAs? String name)

private def stdio : IO.Process.StdioConfig :=
  { stdin := .null, stdout := .piped, stderr := .piped }

private def awaitTask (label : String) (task : Task (Except IO.Error α)) : IO α := do
  let deadline := (← IO.monoMsNow) + 15000
  while !(← IO.hasFinished task) do
    if (← IO.monoMsNow) ≥ deadline then throw <| IO.userError (label ++ " timed out")
    IO.sleep 10
  IO.ofExcept task.get

structure Options where
  program : FilePath
  site : Option FilePath
  dataFile : FilePath
  hostname : String := "127.0.0.1"
  env : Array (String × Option String) := #[("LEAN_WEB_SERVER_ARTIFACT", none)]
  inheritEnv : Bool := true

structure Server where
  url : String
  private child : IO.Process.Child stdio
  private errors : Task (Except IO.Error String)
  private stopped : IO.Ref (Option UInt32)

private def exitCode (child : IO.Process.Child stdio) (stopped : IO.Ref (Option UInt32)) :
    IO (Option UInt32) := do
  if let some code ← stopped.get then return some code
  let code ← child.tryWait
  stopped.set code
  return code

private def waitForExit (child : IO.Process.Child stdio) (stopped : IO.Ref (Option UInt32)) : IO UInt32 := do
  let deadline := (← IO.monoMsNow) + 15000
  repeat
    if let some code ← exitCode child stopped then return code
    if (← IO.monoMsNow) ≥ deadline then
      let result ← ProcessGuard.Posix.signalProcess child.pid .kill
      match result with
      | .ok () => stopped.set (some (← child.wait))
      | .error error => throw <| IO.userError (ProcessGuard.Posix.strerror error)
      throw <| IO.userError "Server exit timed out"
    IO.sleep 10
  throw <| IO.userError "Server did not exit"

private def terminate (child : IO.Process.Child stdio) : IO Unit := do
  match ← ProcessGuard.Posix.signalProcess child.pid .term with
  | .ok () => pure ()
  | .error error => throw <| IO.userError (ProcessGuard.Posix.strerror error)

def Server.close (server : Server) : IO Unit := do
  let code ← match ← exitCode server.child server.stopped with
    | some code => pure code
    | none => terminate server.child *> waitForExit server.child server.stopped
  let errors ← awaitTask "Server stderr" server.errors
  equal ("Server exit: " ++ errors) code 0
  equal "Server stderr" errors ""

def start (options : Options) : IO Server := do
  let child ← IO.Process.spawn {
    toStdioConfig := stdio
    cmd := options.program.toString
    args := (options.site.map (fun site => #["--site", site.toString])).getD #[] ++
      #["--host", options.hostname, "--port", "0", "--data", options.dataFile.toString]
    env := options.env, inheritEnv := options.inheritEnv }
  let errors ← IO.asTask child.stderr.readToEnd .dedicated
  let firstLine ← IO.asTask child.stdout.getLine .dedicated
  let stopped ← IO.mkRef none
  try
    let line ← awaitTask "Server startup" firstLine
    if line.isEmpty then
      let code ← waitForExit child stopped
      throw <| IO.userError s!"Server exited {code}: {← awaitTask "Server stderr" errors}"
    let url ← field (← json line) "url"
    return { url, child, errors, stopped }
  catch error =>
    if (← exitCode child stopped).isNone then
      terminate child
      discard <| waitForExit child stopped
    discard <| awaitTask "Server stdout" firstLine
    discard <| awaitTask "Server stderr" errors
    throw error

def rejectsStartup (options : Options) (message : String := "") : IO Unit := do
  let result : Except IO.Error Server ←
    try pure (Except.ok (← start options)) catch error => pure (Except.error error)
  match result with
  | .ok server => server.close; throw <| IO.userError "Invalid server startup succeeded"
  | .error error =>
      expect ("Expected a nonzero server exit: " ++ toString error)
        ((toString error).startsWith "Server exited " && !(toString error).startsWith "Server exited 0:")
      expect ("Unexpected startup failure: " ++ toString error)
        (message.isEmpty || (toString error).contains message)
      expect "Startup failure must not be a timeout" (!(toString error).contains "timed out")

private def connect (url : HttpLean.Url.Uri) : IO TCP.Socket.Client := do
  expect "Test client requires a loopback HTTP URL"
    (url.scheme == .http && #["127.0.0.1", "localhost"].contains (toString url.host))
  let addresses : Array Net.IPAddr ← (DNS.getAddrInfo (toString url.host) (toString url.effectivePort)).block
  let address ← match addresses[0]? with
    | some (Net.IPAddr.v4 ip) => pure (.v4 ⟨ip, url.effectivePort⟩ : Net.SocketAddress)
    | some (Net.IPAddr.v6 ip) => pure (.v6 ⟨ip, url.effectivePort⟩ : Net.SocketAddress)
    | none => throw <| IO.userError "No loopback address"
  let socket ← TCP.Socket.Client.mk
  (socket.connect address).block
  return socket

private def receive (socket : TCP.Socket.Client) (deadline : Nat) :
    IO (Except HttpLean.Error (Option ByteArray)) := do
  let remaining := deadline - (← IO.monoMsNow)
  if remaining == 0 then return .error .timeout
  try
    let timer ← (Selector.sleep (.ofNat remaining)).block
    (Selectable.one #[
      .case (socket.recvSelector 16384) (fun bytes => pure (.ok bytes)),
      .case timer (fun _ => pure (.error .timeout))]).block
  catch error =>
    IO.eprintln s!"Test HTTP receive failed: {error}"
    return .error .transport

private def connector : HttpLean.Connector := fun url _ => do
  try
    let socket ← connect url
    return .ok {
      send := fun bytes deadline => do
        if (← IO.monoMsNow) ≥ deadline then return .error .timeout
        try
          (socket.send bytes).block
          return .ok ()
        catch error =>
          IO.eprintln s!"Test HTTP send failed: {error}"
          return .error .transport
      recv := receive socket
      close := (socket.shutdown).block }
  catch error =>
    IO.eprintln s!"Test HTTP connection failed: {error}"
    return .error .transport

def request (server : Server) (path : String := "/api/workspace") (method : String := "GET")
    (body : ByteArray := .empty) (headers : HttpLean.Headers := #[]) : IO HttpLean.Response := do
  let client ← HttpLean.Client.createWith connector { timeoutMs := 15000 }
  try checked (method ++ " " ++ path) (← client.send { url := server.url ++ path, method, body, headers })
  finally client.close

def post (server : Server) (body : String) (headers : HttpLean.Headers := #[]) : IO HttpLean.Response :=
  request server "/api/workspace" "POST" body.toUTF8
    (if (headers.get? "content-type").isSome then headers
     else headers.push ("content-type", "application/json"))

def text (response : HttpLean.Response) : IO String :=
  match String.fromUTF8? response.body with
  | some value => pure value
  | none => throw <| IO.userError "Response is not UTF-8"

def responseWorkspace (response : HttpLean.Response) : IO Workspace := do
  equal "Workspace response status" response.status 200
  checked "Workspace response" (decodeWorkspace (← text response))

def workspace (server : Server) : IO Workspace := do
  let response ← request server
  equal "Workspace cache policy" (response.headers.get? "cache-control") (some "no-store")
  responseWorkspace response

def savedWorkspace (path : FilePath) : IO Workspace := do
  checked "Saved workspace" (decodeWorkspace (← IO.FS.readFile path))

def command (state : Workspace) (kind : String) (item : WorkItem) : IO String :=
  checked "Command" (encodeCommand ⟨kind, state.revision, item⟩)

def draft (state : Workspace) (title : String := "Prepare the customer interview") : IO WorkItem := do
  let some template := state.items.head? | throw <| IO.userError "Missing template task"
  return { template with id := 0, title, status := "backlog", due := "2026-10-02" }

structure Inputs where
  program : FilePath
  site : FilePath
  artifact : FilePath

structure Fixture where
  directory : FilePath
  options : Options
  private current : IO.Ref Server

def Fixture.server (fixture : Fixture) : IO Server := fixture.current.get

def Fixture.restart (fixture : Fixture) : IO Unit := do
  (← fixture.server).close
  fixture.current.set (← start fixture.options)

def withServer (options : Options) (run : Server → IO α) : IO α := do
  let server ← start options
  try run server finally server.close

def fixture (inputs : Inputs) (run : Fixture → IO Unit) (initial : Option Workspace := none) : IO Unit :=
  IO.FS.withTempDir fun directory => do
    let options : Options := {
      program := inputs.program, site := some inputs.site
      dataFile := directory / "private" / "workspace.json" }
    if let some initial := initial then
      IO.FS.createDirAll (directory / "private")
      IO.FS.writeFile options.dataFile (← checked "Initial workspace" (encodeWorkspace initial))
    let current ← IO.mkRef (← start options)
    try run { directory, options, current } finally (← current.get).close

def fileMode (path : FilePath) : IO UInt64 := do
  match ← ProcessGuard.Posix.statPathFollow path.toString with
  | .ok stat => pure (stat.mode &&& 0o777)
  | .error error => throw <| IO.userError (ProcessGuard.Posix.strerror error)

partial def copyTree (source destination : FilePath) : IO Unit := do
  if (← source.metadata).type == .dir then
    IO.FS.createDirAll destination
    for entry in ← source.readDir do copyTree entry.path (destination / entry.fileName)
  else
    IO.FS.writeBinFile destination (← IO.FS.readBinFile source)
    IO.Prim.setAccessRights destination (← fileMode source).toUInt32

def symlink (source destination : FilePath) : IO Unit := do
  let result ← IO.Process.output { cmd := "ln", args := #["-s", source.toString, destination.toString] }
  equal ("Create symlink: " ++ result.stderr) result.exitCode 0

def assets (inputs : Inputs) : IO (Array Lean.Json) := do
  let manifest ← json (← IO.FS.readFile (inputs.site / "manifests" / "assets.json"))
  checked "Assets" ((← checked "Assets" (manifest.getObjVal? "assets")).getArr?)

def chunkedPost (server : Server) : IO HttpLean.Response := do
  let url ← checked "Server URL" ((HttpLean.Url.parseInitial server.url).mapError reprStr)
  let socket ← connect url
  try
    let head := "POST /api/workspace HTTP/1.1\r\nHost: " ++ url.authority ++
      "\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"
    let chunks := [("8000", 32768), ("8001", 32769)].map fun (size, count) =>
      size ++ "\r\n" ++ String.ofList (List.replicate count ' ') ++ "\r\n"
    (socket.send (head ++ String.join chunks ++ "0\r\n\r\n").toUTF8).block
    let deadline := (← IO.monoMsNow) + 15000
    let mut decoder := HttpLean.Protocol.Decoder.create {} "POST" 8388608
    let mut body := ByteArray.empty
    repeat
      let (chunks, next) := decoder.takeChunks
      decoder := next
      for chunk in chunks do body := body ++ chunk
      if let some (response, _) ← checked "Chunked response" decoder.completed? then
        return { response with body }
      match ← checked "Chunked receive" (← receive socket deadline) with
      | some bytes => decoder ← checked "Chunked response" (decoder.feed bytes)
      | none => decoder ← checked "Chunked response EOF" decoder.finish
    throw <| IO.userError "Missing chunked response"
  finally
    try (socket.shutdown).block catch _ => pure ()

end Web.Examples.Workspace.Server.Test
