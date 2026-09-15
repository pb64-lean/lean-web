import Server.Native.Selector
import Std.Http.Server

namespace Web.Server.Native

open Std Async

structure MonitoredTransport where
  client : TCP.Socket.Client
  context : CancellationContext
  chunks : CloseableChannel ByteArray
  pending : Mutex ByteArray
  private eofDelivered : Mutex Bool
  private stopped : Mutex Bool
  private finished : IO.Promise Unit

namespace MonitoredTransport

def stop (transport : MonitoredTransport) : IO Unit := do
  let first ← transport.stopped.atomically do
    let stopped ← get
    set true
    return !stopped
  if first then
    transport.context.cancel .cancel
    try transport.client.native.cancelRecv catch _ => pure ()
    discard <| transport.chunks.close.toBaseIO
    try discard <| transport.client.native.shutdown catch _ => pure ()

def new (client : TCP.Socket.Client) (context : CancellationContext) (capacity : Nat) : IO MonitoredTransport := do
  return {
    client
    context
    chunks := ← CloseableChannel.new (some (max 1 capacity))
    pending := ← Mutex.new ByteArray.empty
    eofDelivered := ← Mutex.new false
    stopped := ← Mutex.new false
    finished := ← IO.Promise.new }

-- Input EOF preserves the peer's ability to receive a response.
def monitor (transport : MonitoredTransport) (chunkBytes : Nat) : Async Unit := do
  try
    while !(← transport.context.isCancelled) do
      let result ← Selectable.one #[
        .case (transport.client.recvSelector (max 1 chunkBytes).toUInt64) (fun data => pure (some data)),
        .case transport.context.doneSelector (fun _ => pure none)]
      match result with
      | none => break
      | some none =>
        discard <| transport.chunks.close.toBaseIO
        break
      | some (some data) =>
        let pending ← transport.chunks.send data
        let sending := pending.map fun result => result.mapError fun error => IO.userError (toString error)
        let delivered ← Selectable.one #[
          .case (taskSelector sending) (fun _ => pure true),
          .case transport.context.doneSelector (fun _ => pure false)]
        unless delivered do break
  catch _ => transport.context.cancel (.custom "peer-disconnected")
  finally
    try
      if ← transport.context.isCancelled then transport.stop
    finally transport.finished.resolve ()

def wait (transport : MonitoredTransport) : Async Unit := await transport.finished

private def split (transport : MonitoredTransport) (expect : UInt64) (data : ByteArray) : Async (Option ByteArray) := do
  let size := max 1 expect.toNat
  let value := data.extract 0 size
  transport.pending.atomically (set (data.extract size data.size))
  return some value

def recvSelector (transport : MonitoredTransport) (expect : UInt64) : Selector (Option ByteArray) :=
  let source := mapSelector transport.chunks.recvSelector fun value => do
    match value with
    | none =>
      transport.eofDelivered.atomically (set true)
      pure none
    | some data => transport.split expect data
  {
    tryFn := do
      if ← transport.eofDelivered.atomically get then return none
      let pending ← transport.pending.atomically do
        let value ← get
        if value.isEmpty then return none
        set ByteArray.empty
        return some value
      if let some pending := pending then return some (← transport.split expect pending)
      source.tryFn
    -- Std.Http polls the transport while streaming, so EOF is delivered once.
    registerFn waiter := do
      unless ← transport.eofDelivered.atomically get do source.registerFn waiter
    unregisterFn := source.unregisterFn }

def sendAll (transport : MonitoredTransport) (data : Array ByteArray) : Async Unit := do
  try
    let sending ← transport.client.sendAll data |>.asTask
    Selectable.one #[
      .case (taskSelector sending) pure,
      .case transport.context.doneSelector (fun _ => throw <| IO.userError "WEB_CANCELLED")]
  catch error =>
    transport.context.cancel (.custom "peer-disconnected")
    throw error

instance : Http.Transport MonitoredTransport where
  recv transport expect := Selectable.one #[.case (transport.recvSelector expect) pure]
  recvSelector := MonitoredTransport.recvSelector
  sendAll := MonitoredTransport.sendAll
  close := MonitoredTransport.stop

end MonitoredTransport
end Web.Server.Native
