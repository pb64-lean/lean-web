import Server.Native.Server
import Ws.Server
import Ws.Transport.Plain

namespace Web.Server.Native.WebSocket

open Std Async

abbrev Policy := Scope → Authority → Ws.Server.Request → Async Ws.Server.Decision
abbrev Application := Scope → Authority → Ws.Server.Session → Async Unit

structure Config where
  websocket : Ws.Server.Config := {}
  allowOrigin : Option (String → Bool) := none

private def opening (head : Http.Request.Head) : Except Ws.Error Ws.Handshake.Http1.Head := do
  let version : Ws.Handshake.Http1.Version := match head.version with
    | .v10 => ⟨1, 0⟩ | .v11 => ⟨1, 1⟩ | .v20 => ⟨2, 0⟩ | .v30 => ⟨3, 0⟩
  let headers ← head.headers.toList.toArray.mapM fun (name, value) =>
    Ws.Header.ofString (toString name) (toString value)
  return {
    startLine := .request {method := toString head.method, target := toString head.uri, version}
    headers
  }

private def selected (head : Http.Request.Head) : Bool :=
  head.headers.toList.any fun (name, value) =>
    (toString name).toLower == "upgrade" &&
      ((toString value).splitOn ",").any (fun value => value.trimAscii.toString.toLower == "websocket")

private def originAllowed (options : Options) (config : Config) (authority : Authority)
    (request : Ws.Server.Request) : Bool :=
  match request.origin? with
  | some origin => (config.allowOrigin.getD (· == options.security.origin)) origin
  | none => authority.credential != .cookie || !options.security.requireCookieOrigin

private def stream (transport : MonitoredTransport) (remaining : ByteArray)
    (config : Config) : IO Ws.Transport.ByteStream := do
  let writer ← Ws.Transport.Plain.ofSocket transport.client {
    retireTimeoutMs := config.websocket.retirementTimeoutMs
  }
  let cancelled ← CancellationToken.new
  let result : Ws.Transport.ByteStream := {
    writer with
    recvImpl := fun _ => do
      try
        Selectable.one #[
          .case (transport.recvSelector 16384) (fun bytes => pure (.ok bytes)),
          .case cancelled.selector (fun _ => pure (.error (.cancelled))),
          .case transport.context.doneSelector (fun _ => pure (.error (.cancelled)))]
      catch error => return .error (.io "receive" error)
    abortImpl := do
      discard <| Http2.CancellationToken.cancel cancelled
      writer.abort
  }
  Ws.Transport.Http1.withInitialInbound result remaining

private def closeReason (scope : Scope) (result : Except Ws.Server.Error Unit) : IO CloseReason := do
  if let some reason ← scope.reason then return reason
  if let some reason ← scope.context.getCancellationReason then
    return match reason with
      | .shutdown => .shutdown
      | .deadline => .timeout
      | .custom "peer-disconnected" => .disconnected
      | _ => .cancelled
  return match result with
    | .ok _ => .completed
    | .error error => if error.kind == .timeout then .timeout else .failed

private def reportFailure (options : Options) (result : Except Ws.Server.Error Unit) : IO Unit := do
  if let .error error := result then
    if [.application, .policy, .runtime].contains error.kind then
      try options.onFailure (IO.userError error.message) catch _ => pure ()

private def handle (options : Options) (policy : Policy) (application : Application)
    (config : Config) (head : Http.Request.Head) (remaining : ByteArray)
    (transport : MonitoredTransport) : ContextAsync Unit := do
  let scope ← Scope.new (← ContextAsync.getContext) options.onCleanupError
  background scope.watch
  let owned ← IO.mkRef (none : Option Ws.Transport.ByteStream)
  try
    options.onScope scope
    let stream ← stream transport remaining config
    owned.set (some stream)
    let _ ← scope.acquire stream.abort
    let authority ← IO.mkRef (none : Option Authority)
    let metadata := requestMetadata head options.limits
    let head ← match opening head with
      | .ok head => pure head
      | .error error => throw <| IO.userError error.message
    let decide : Ws.Server.Policy := fun request => do
      scope.check
      let allowed ← match metadata with
        | .error failure => pure (.error failure)
        | .ok metadata => options.authorize scope metadata
      match allowed with
      | .error failure => return .reject {status := failure.status, reason := failure.id}
      | .ok authenticated =>
        unless originAllowed options config authenticated request do return .reject {status := 403}
        let decision ← policy scope authenticated request
        if let .accept _ := decision then authority.set (some authenticated)
        return decision
    let run : Ws.Server.Application := fun session => do
      scope.check
      let some authenticated ← authority.get
        | throw <| IO.userError "WEB_WEBSOCKET_AUTHORITY"
      let _ ← scope.acquire (Ws.Connection.requestAbort session.connection)
      application scope authenticated session
    let result ← Ws.Server.handleHttp1Request stream head decide run config.websocket
    scope.close (← closeReason scope result)
    reportFailure options result
  catch error =>
    scope.close (← closeReason scope (.error {kind := .application, message := toString error}))
    try options.onFailure error catch _ => pure ()
  finally
    if let some stream ← owned.get then
      stream.abort
      stream.retire
    scope.close .completed

def upgrade (policy : Policy) (application : Application) (config : Config := {}) : Upgrade :=
  fun options head => if selected head then some (handle options policy application config head) else none

end Web.Server.Native.WebSocket
