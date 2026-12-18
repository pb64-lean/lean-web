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

private def websocketHeaders (headers : Headers) : Except Ws.Error Ws.Headers :=
  headers.toArray.mapM fun (name, value) => Ws.Header.ofString name value

private def validateDecision (limits : Limits) (decision : Ws.Server.Decision) : Ws.Server.Decision := Id.run do
  let (status, extraHeaders) := match decision with
    | .accept response => (101, response.extraHeaders)
    | .reject response => (response.status, response.extraHeaders)
  -- HTTP field values can contain non-UTF-8 octets. Count wire bytes before checking syntax.
  if Ws.Headers.serializedSize extraHeaders > limits.headerBytes then return .reject {status := 500}
  let headers := extraHeaders.toList.map fun field =>
    (field.name, String.ofList (field.value.toList.map Char.ofUInt8))
  let policy := Response.policy limits
  let policy := { policy with minStatus := 101, headers := { policy.headers with maxBytes := none } }
  unless (HttpLean.Validation.validateResponseHead status headers policy).isOk &&
      Headers.validForStatus headers status do return .reject {status := 500}
  return decision

#guard Id.run do
  let .ok valid := websocketHeaders [("WWW-Authenticate", "Basic realm=\"private\"")] | return false
  let .ok extraHeaders := Ws.Headers.insertBytes valid "x-info" ⟨#[0xff]⟩ | return false
  let .accept _ := validateDecision {} (.accept {extraHeaders}) | return false
  let .ok invalid := websocketHeaders [("WWW-Authenticate", "Basic realm=\"unterminated")] | return false
  let .reject response := validateDecision {} (.accept {extraHeaders := invalid}) | return false
  return response.status == 500 && response.extraHeaders.isEmpty

private def opening (head : Http.Request.Head) : Except Ws.Error Ws.Handshake.Http1.Head := do
  let version : Ws.Handshake.Http1.Version := match head.version with
    | .v10 => ⟨1, 0⟩ | .v11 => ⟨1, 1⟩ | .v20 => ⟨2, 0⟩ | .v30 => ⟨3, 0⟩
  let headers ← websocketHeaders (head.headers.toList.map fun (name, value) => (toString name, toString value))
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

private def closeScope (scope : Scope) (fallback : CloseReason) : IO Unit := do
  scope.close (match ← scope.context.getCancellationReason with
    | some .shutdown => .shutdown
    | some .deadline => .timeout
    | some (.custom "peer-disconnected") => .disconnected
    | some _ => .cancelled
    | none => fallback)

private def watchConnection (scope : Scope) (connection : Ws.Connection.Connection)
    (applicationFailed : IO.Promise Unit) : Async Unit := do
  let termination ← try Ws.Connection.wait connection catch _ => return ← closeScope scope .failed
  let failed ← applicationFailed.isResolved
  closeScope scope (match termination.kind with
    | .clean => .completed
    | .endOfStream => .disconnected
    | .timeout => .timeout
    | .aborted => if failed then .failed else .cancelled
    | .protocolError | .transportError => .failed)

private def reportFailure (options : Options) (error : IO.Error) : IO Unit :=
  try options.onFailure error catch _ => pure ()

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
      | .error failure =>
        let .ok extraHeaders := websocketHeaders failure.requiredHeaders | return .reject {status := 500}
        return validateDecision options.limits (.reject {
          status := failure.status, reason := failure.id, extraHeaders})
      | .ok authenticated =>
        scope.check
        unless originAllowed options config authenticated request do return .reject {status := 403}
        let decision := validateDecision options.limits (← policy scope authenticated request)
        scope.check
        if let .accept _ := decision then authority.set (some authenticated)
        return decision
    let watcher ← IO.mkRef (none : Option (AsyncTask Unit))
    let run : Ws.Server.Application := fun session => do
      scope.check
      let some authenticated ← authority.get
        | throw <| IO.userError "WEB_WEBSOCKET_AUTHORITY"
      let _ ← scope.acquire (Ws.Connection.requestAbort session.connection)
      scope.check
      let applicationFailed ← IO.Promise.new
      watcher.set (some (← (watchConnection scope session.connection applicationFailed).asTask))
      try application scope authenticated session
      catch error =>
        applicationFailed.resolve ()
        throw error
    let result ← Ws.Server.handleHttp1Request stream head decide run config.websocket
    if let some task ← watcher.get then
      await task
    else
      closeScope scope (match result with
        | .ok _ => .completed
        | .error error => if error.kind == .timeout then .timeout else .failed)
    if let .error error := result then
      if [.application, .policy, .runtime].contains error.kind then
        reportFailure options (IO.userError error.message)
  catch error =>
    closeScope scope .failed
    reportFailure options error
  finally
    scope.close .completed
    scope.wait
    if let some stream ← owned.get then
      stream.abort
      stream.retire

def upgrade (policy : Policy) (application : Application) (config : Config := {}) : Upgrade :=
  fun options head => if selected head then some (handle options policy application config head) else none

end Web.Server.Native.WebSocket
