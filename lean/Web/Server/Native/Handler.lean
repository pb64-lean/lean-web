import Server.Native.Body
import HttpLean.Body
import HttpLean.Response
import Server.Model
import Std.Http.Server.Handler

namespace Web.Server.Native

open Std Async

structure Reply where
  response : Web.Server.Response := {}
  stream : Option Http.Body.Any := none

def Reply.full (response : Web.Server.Response) : Reply := ⟨response, none⟩

abbrev Authenticate := Scope → Web.Server.Request → Async (Except Failure Authority)
abbrev Handler := Scope → Authority → Web.Server.Request → Async (Except Failure Reply)

structure Options where
  limits : Limits := {}
  security : Security
  maxConnections : Nat := 256
  maxRequests : Nat := 100
  readAheadChunks : Nat := 128
  receiveBytes : Nat := 8192
  headerTimeoutMs : Nat := 5000
  authenticate : Authenticate := fun _ _ => pure (.ok {})
  onScope : Scope → IO Unit := fun _ => pure ()
  onCleanupError : Array IO.Error → IO Unit := fun _ => pure ()
  onFailure : IO.Error → IO Unit := fun _ => pure ()

private def responseHead (response : Web.Server.Response) (limits : Limits := {}) : Except Failure Http.Response.Builder :=
  let policy := Web.Server.Response.policy limits
  -- Response.validate checks application header budgets before adding framework defaults.
  let policy := { policy with headers := { policy.headers with maxCount := none, maxBytes := none } }
  (HttpLean.responseHead response.status response.headers policy).mapError fun _ => .response

private def plain (response : Web.Server.Response) : Async (Http.Response Http.Body.Any) := do
  let response := match response.validate with | .ok response => response | .error failure => failure.toResponse
  let head := (responseHead response).toOption.getD (Http.Response.new.status .internalServerError)
  let body ← Http.Body.Full.ofByteArray response.body
  return head.body (Http.Body.Any.ofBody body)

private def failureResponse (failure : Failure) : Async (Http.Response Http.Body.Any) := plain failure.toResponse

private def cancellationReason (scope : Scope) : IO (Option CloseReason) := do
  if let some reason ← scope.reason then return some reason
  unless ← scope.context.isCancelled do return none
  return some (match ← scope.context.getCancellationReason with
    | some .deadline => .timeout
    | some .shutdown => .shutdown
    | some (.custom "peer-disconnected") => .disconnected
    | _ => .cancelled)

private def readRequest (scope : Scope) (request : Http.Request Http.Body.Stream) (limits : Limits) : Async (Except Failure Web.Server.Request) := do
  let receive : Async (Except Failure (Option ByteArray)) := do
    scope.check
    let chunk ← Selectable.one #[
      .case (Http.Body.recvSelector request.body) pure,
      .case scope.context.doneSelector (fun _ => throw <| IO.userError "WEB_CANCELLED")]
    return .ok (chunk.map (·.data))
  let collected ← HttpLean.Body.readBounded receive limits.requestBytes
  let bytes ← match collected with
    | .ok bytes => pure bytes
    | .error .limit => return .error .requestLimit
    | .error (.receive failure) => return .error failure
  let raw : RawRequest := {
    method := toString request.line.method
    target := toString request.line.uri
    headers := request.line.headers.toList.map fun (name, value) => (toString name, toString value)
    body := bytes }
  return raw.validate limits

private inductive Phase where
  | waiting | sending | expired
  deriving BEq

private def deadline (scope : Scope) (connection : CancellationContext) (phase : Mutex Phase) (milliseconds : Nat) : Async Unit := do
  let expired ← Selectable.one #[
    .case (← Selector.sleep ⟨Int.ofNat milliseconds⟩) (fun _ => pure true),
    .case scope.context.doneSelector (fun _ => pure false)]
  if expired then
    let sending ← phase.atomically do
      let current ← get
      set Phase.expired
      return current == .sending
    scope.close .timeout
    if sending && (← scope.reason) == some .timeout then connection.cancel .deadline

private def process (options : Options) (handler : Handler) (scope : Scope)
    (request : Http.Request Http.Body.Stream) : Async (Except Failure Reply) := do
  let parsed ← readRequest scope request options.limits
  let .ok request := parsed | return parsed.map fun _ => Reply.full {}
  scope.check
  let authenticated ← options.authenticate scope request
  let .ok authority := authenticated | return authenticated.map fun _ => Reply.full {}
  match options.security.check authority request with
  | .error failure => return .error failure
  | .ok () => pure ()
  scope.check
  let result ← handler scope authority request
  let result ← match result with
    | .ok reply =>
      match reply.stream with
      | some body => return .ok { reply with stream := some (← ScopedBody.own scope body) }
      | none => pure (.ok reply)
    | .error failure => pure (.error failure)
  scope.check
  return result

structure NativeHandler where
  options : Options
  handler : Handler
  requests : RequestGroup

private def onRequest (self : NativeHandler) (request : Http.Request Http.Body.Stream) : ContextAsync (Http.Response Http.Body.Any) := do
  let connection ← ContextAsync.getContext
  let scope ← Scope.new connection self.options.onCleanupError
  self.requests.add scope
  let _ ← scope.acquire request.body.close.block
  background scope.watch
  let phase ← Mutex.new Phase.waiting
  background (deadline scope connection phase self.options.limits.timeoutMs)
  try
    self.options.onScope scope
    let task ← (process self.options self.handler scope request).asTask
    let result ← Selectable.one #[
      .case (taskSelector task) (fun value => pure (some value)),
      .case scope.context.doneSelector (fun _ => pure none)]
    let failure ← match result with
      | none => pure (some (if (← scope.reason) == some .timeout then Failure.timeout else .cancelled))
      | some (.error error) => pure (some error)
      | some (.ok _) => pure none
    if let some failure := failure then
      let reason ← cancellationReason scope
      scope.close (if failure == .timeout then .timeout
        else if failure == .cancelled then reason.getD .cancelled else .failed)
      return ← failureResponse failure
    let some (.ok reply) := result | return ← failureResponse .internal
    let checked := reply.response.validate self.options.limits
    let .ok checked := checked | scope.close .failed; return ← failureResponse .response
    if reply.stream.isSome && !checked.body.isEmpty then
      scope.close .failed
      return ← failureResponse .response
    let body ← match reply.stream with
      | some body => pure body
      | none => do
        let body ← Http.Body.Full.ofByteArray checked.body
        ScopedBody.own scope (Http.Body.Any.ofBody body)
    if let some (.fixed size) ← body.getKnownSize then
      if size > self.options.limits.responseBytes then
        body.close
        scope.close .failed
        return ← failureResponse .responseLimit
    let .ok head := responseHead checked self.options.limits | scope.close .failed; return ← failureResponse .response
    let accepted ← phase.atomically do
      if (← get) == .expired then return false
      set Phase.sending
      return true
    unless accepted do
      body.close
      scope.close .timeout
      return ← failureResponse .timeout
    let wrapped ← ScopedBody.new scope body self.options.limits.responseBytes
    return head.body (Http.Body.Any.ofBody wrapped)
  catch error =>
    let reason ← cancellationReason scope
    scope.close (reason.getD .failed)
    if reason.isNone then
      try self.options.onFailure error catch _ => pure ()
    return ← failureResponse (match reason with
      | some .timeout => .timeout
      | some .cancelled | some .disconnected | some .shutdown => .cancelled
      | _ => .internal)

instance : Http.Server.Handler NativeHandler where
  onRequest := onRequest
  onFailure self error := do
    try self.options.onFailure error catch _ => pure ()

end Web.Server.Native
