import Server.Native.Handler
import Server.Native.Transport

namespace Web.Server.Native

open Std Async

abbrev Upgrade := Options → Http.Server.UpgradeHandler MonitoredTransport

private structure RunningState where
  accepting : Bool := true
  nextId : Nat := 0
  connections : TreeMap Nat CancellationContext := {}

structure RunningServer where
  address : Net.SocketAddress
  context : CancellationContext
  private state : Mutex RunningState
  private finished : IO.Promise Unit

namespace RunningServer

def stop (server : RunningServer) : IO Unit := server.context.cancel .shutdown

def wait (server : RunningServer) : Async Unit := await server.finished

def stopAndWait (server : RunningServer) : Async Unit := do
  server.stop
  server.wait

def activeConnections (server : RunningServer) : IO Nat :=
  server.state.atomically do return (← get).connections.size

private def unregister (server : RunningServer) (id : Nat) : IO Unit := do
  let done ← server.state.atomically do
    modify fun state => { state with connections := state.connections.erase id }
    return !(← get).accepting && (← get).connections.isEmpty
  if done then server.finished.resolve ()

private def finishAccepting (server : RunningServer) : IO Unit := do
  let connections ← server.state.atomically do
    modify fun state => { state with accepting := false }
    return (← get).connections
  if connections.isEmpty then server.finished.resolve ()
  let reason := (← server.context.getCancellationReason).getD .shutdown
  for (_, connection) in connections do connection.cancel reason

end RunningServer

def Options.validate (options : Options) : Except Failure Unit := do
  options.limits.validate
  options.security.validate
  unless options.maxConnections > 0 && options.maxConnections ≤ 65535 && options.maxRequests > 0 &&
      options.readAheadChunks > 0 && options.readAheadChunks ≤ 1024 &&
      options.receiveBytes > 0 && options.receiveBytes ≤ 1048576 &&
      options.headerTimeoutMs > 0 && options.headerTimeoutMs ≤ options.limits.timeoutMs do
    throw .configuration

private def httpConfig (options : Options) : Http.Config := {
  maxConnections := options.maxConnections
  maxRequests := options.maxRequests
  maxHeaders := options.limits.headers
  maxHeaderBytes := options.limits.headerBytes
  maxUriLength := options.limits.target.bytes
  maxStartLineLength := options.limits.target.bytes + 64
  maxBodySize := options.limits.requestBytes
  maxChunkSize := options.limits.requestBytes
  maximumRecvSize := options.receiveBytes
  defaultPayloadBytes := options.receiveBytes
  headerTimeout := ⟨Int.ofNat options.headerTimeoutMs⟩
  lingeringTimeout := ⟨Int.ofNat options.limits.timeoutMs⟩
  serverName := none }

private def reportFailure (options : Options) (error : IO.Error) : IO Unit := do
  try options.onFailure error catch _ => pure ()

private def shutdownClient (client : TCP.Socket.Client) : IO Unit := do
  try discard <| client.native.shutdown catch _ => pure ()

private def serveClient (client : TCP.Socket.Client) (connection : CancellationContext)
    (options : Options) (handler : ApplicationHandler) (upgrade : Upgrade) : Async Unit := do
  let transport ← MonitoredTransport.new client connection options.readAheadChunks
  let requests ← RequestGroup.new
  background (transport.monitor options.receiveBytes)
  try
    Http.Server.serveConnection transport { options, handler, requests : NativeHandler }
      (httpConfig options) .empty (upgrade options) |>.runIn connection
  catch error => reportFailure options error
  finally
    let reason ← connection.getCancellationReason
    connection.cancel .cancel
    transport.stop
    requests.close (match reason with
      | some .shutdown => .shutdown
      | some .deadline => .timeout
      | some (.custom "peer-disconnected") => .disconnected
      | _ => .cancelled)
    transport.wait

private def acceptLoop (server : RunningServer) (listener : TCP.Socket.Server)
    (options : Options) (handler : ApplicationHandler) (upgrade : Upgrade) : Async Unit := do
  try
    while !(← server.context.isCancelled) do
      let accepted ← Selectable.one #[
        .case listener.acceptSelector (fun client => pure (some client)),
        .case server.context.doneSelector (fun _ => pure none)]
      let some client := accepted | break
      let registered ← server.state.atomically do
        let state ← get
        if state.connections.size ≥ options.maxConnections || (← server.context.isCancelled) then return none
        let connection ← CancellationContext.new
        set { state with nextId := state.nextId + 1, connections := state.connections.insert state.nextId connection }
        return some (state.nextId, connection)
      if let some (id, connection) := registered then background do
        try serveClient client connection options handler upgrade
        finally server.unregister id
      else shutdownClient client
  catch error =>
    reportFailure options error
    server.stop
  finally
    try listener.native.cancelAccept finally server.finishAccepting

private def serveWith (address : Net.SocketAddress) (handler : ApplicationHandler)
    (options : Options) (upgrade : Upgrade) : Async RunningServer := do
  match options.validate with
  | .error _ => throw <| IO.userError "WEB_SERVER_CONFIGURATION"
  | .ok () => pure ()
  let listener ← TCP.Socket.Server.mk
  listener.bind address
  listener.listen 1024
  listener.noDelay
  let server : RunningServer := {
    address := ← listener.getSockName
    context := ← CancellationContext.new
    state := ← Mutex.new {}
    finished := ← IO.Promise.new }
  background (acceptLoop server listener options handler upgrade)
  return server

def serve (address : Net.SocketAddress) (handler : Handler) (options : Options)
    (upgrade : Upgrade := fun _ _ => none) : Async RunningServer :=
  serveWith address (.buffered handler) options upgrade

def serveStreaming (address : Net.SocketAddress) (handler : StreamingHandler)
    (options : Options) (upgrade : Upgrade := fun _ _ => none) : Async RunningServer :=
  serveWith address (.streaming handler) options upgrade

end Web.Server.Native
