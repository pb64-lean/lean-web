import Server.Native.Body
import HttpLean.Body
import HttpLean.Response
import Route.Route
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

private structure LimitedRequestBody where
  scope : Scope
  body : Http.Body.Any
  limit : Nat
  consumed : Mutex Nat
  stopped : Mutex (Option Failure)

namespace LimitedRequestBody

private def stop (body : LimitedRequestBody) (failure : Failure) : IO Unit :=
  body.stopped.atomically do
    if (← get).isNone then set (some failure)

private def check (body : LimitedRequestBody) : Async Unit := do
  if ← body.scope.context.isCancelled then
    body.stop .cancelled
    throw <| IO.userError "WEB_CANCELLED"

private def consume (body : LimitedRequestBody) (chunk : Option Http.Chunk)
    : Async (Option Http.Chunk) := do
  body.check
  if let some chunk := chunk then
    let size ← body.consumed.atomically do
      modify (· + chunk.data.size)
      get
    if size > body.limit then
      body.stop .requestLimit
      throw <| IO.userError "WEB_REQUEST_LIMIT"
  return chunk

private def recv (body : LimitedRequestBody) : Async (Option Http.Chunk) := do
  let chunk ← Selectable.one #[
    .case body.body.recvSelector pure,
    .case body.scope.context.doneSelector fun _ => do
      body.stop .cancelled
      throw <| IO.userError "WEB_CANCELLED"]
  body.consume chunk

private def tryRecv (body : LimitedRequestBody) : Async (Option (Option Http.Chunk)) := do
  body.check
  match ← body.body.tryRecv with
  | none => return none
  | some chunk => return some (← body.consume chunk)

private def recvSelector (body : LimitedRequestBody) : Selector (Option Http.Chunk) :=
  let source := mapSelector body.body.recvSelector body.consume
  let cancelled := mapSelector body.scope.context.doneSelector fun _ => do
    body.stop .cancelled
    throw <| IO.userError "WEB_CANCELLED"
  {
    tryFn := do
      match ← cancelled.tryFn with
      | some result => return some result
      | none => source.tryFn
    registerFn waiter := do
      cancelled.registerFn waiter
      source.registerFn waiter
    unregisterFn := do
      cancelled.unregisterFn
      source.unregisterFn
  }

private def knownSize (body : LimitedRequestBody) : Async (Option Http.Body.Length) := do
  body.check
  let size ← body.body.getKnownSize
  if let some (.fixed size) := size then
    if size > body.limit then
      body.stop .requestLimit
      throw <| IO.userError "WEB_REQUEST_LIMIT"
  return size

instance : Http.Body LimitedRequestBody where
  recv := recv
  close body := body.body.close
  isClosed body := body.body.isClosed
  recvSelector := recvSelector
  tryRecv := tryRecv
  getKnownSize := knownSize
  setKnownSize body size := body.body.setKnownSize size

def create (scope : Scope) (body : Http.Body.Any) (limit : Nat) : IO LimitedRequestBody := do
  return { scope, body, limit, consumed := ← Mutex.new 0, stopped := ← Mutex.new none }

def failure (body : LimitedRequestBody) : IO (Option Failure) :=
  body.stopped.atomically get

def drain (body : LimitedRequestBody) : Async (Except Failure Unit) := do
  try
    let mut done := false
    while !done do
      if (← body.recv).isNone then done := true
    return .ok ()
  catch _ => return .error ((← body.failure).getD .internal)

end LimitedRequestBody

structure StreamingRequest where
  method : String
  target : Route.Target
  headers : Headers
  rawTarget : String
  body : Http.Body.Any
  maximumBytes : Nat

def StreamingRequest.metadata (request : StreamingRequest) : Web.Server.Request := {
  method := request.method
  target := request.target
  headers := request.headers
  body := .empty
  rawTarget := request.rawTarget
}

def StreamingRequest.collect (request : StreamingRequest) : Async (Except Failure ByteArray) := do
  let receive : Async (Except Failure (Option ByteArray)) := do
    try return .ok ((← request.body.recv).map (·.data))
    catch _ => return .error .internal
  match ← HttpLean.Body.readBounded receive request.maximumBytes with
  | .ok bytes => return .ok bytes
  | .error .limit => return .error .requestLimit
  | .error (.receive failure) => return .error failure

abbrev StreamingHandler := Scope → Authority → StreamingRequest → Async (Except Failure Reply)

private def routeRequest (router : Route.Router α) (rawTarget : String)
    : Except Failure (Option α) :=
  (router.parse rawTarget).mapError fun _ => .target

namespace Handler

def routed (router : Route.Router α)
    (handler : Scope → Authority → α → Web.Server.Request → Async (Except Failure Reply)) : Handler :=
  fun scope authority request => do
    let rawTarget := if request.rawTarget.isEmpty then request.target.print else request.rawTarget
    match routeRequest router rawTarget with
    | .error failure => return .error failure
    | .ok none => return .ok (.full { status := 404 })
    | .ok (some route) => handler scope authority route request

end Handler

namespace StreamingHandler

def routed (router : Route.Router α)
    (handler : Scope → Authority → α → StreamingRequest → Async (Except Failure Reply)) : StreamingHandler :=
  fun scope authority request => do
    let rawTarget := if request.rawTarget.isEmpty then request.target.print else request.rawTarget
    match routeRequest router rawTarget with
    | .error failure => return .error failure
    | .ok none => return .ok (.full { status := 404 })
    | .ok (some route) => handler scope authority route request

end StreamingHandler

inductive ApplicationHandler where
  | buffered (handler : Handler)
  | streaming (handler : StreamingHandler)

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

def requestMetadata (head : Http.Request.Head) (limits : Limits := {}) : Except Failure Web.Server.Request :=
  ({ method := toString head.method
     target := toString head.uri
     headers := head.headers.toList.map fun (name, value) => (toString name, toString value)
     body := .empty } : RawRequest).validate limits

private def readRequest (scope : Scope) (request : Http.Request Http.Body.Stream) (limits : Limits) : Async (Except Failure Web.Server.Request) := do
  let receive : Async (Except Failure (Option ByteArray)) := do
    scope.check
    try return .ok ((← request.body.recv).map (·.data))
    catch _ =>
      scope.check
      return .error .payload
  let collected ← HttpLean.Body.readBounded receive limits.requestBytes
  let bytes ← match collected with
    | .ok bytes => pure bytes
    | .error .limit => return .error .requestLimit
    | .error (.receive failure) => return .error failure
  return (requestMetadata request.line limits).map fun metadata => { metadata with body := bytes }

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

def Options.authorize (options : Options) (scope : Scope)
    (request : Web.Server.Request) : Async (Except Failure Authority) := do
  scope.check
  let authenticated ← options.authenticate scope request
  let .ok authority := authenticated | return authenticated
  match options.security.check authority request with
  | .error failure => return .error failure
  | .ok () => return .ok authority

private def ownReply (scope : Scope) (limits : Limits) (result : Except Failure Reply) : Async (Except Failure Reply) := do
  let .ok reply := result | return result
  let some stream := reply.stream | return result
  let stream ← ScopedBody.own scope stream
  let policy := Web.Server.Response.policy limits
  if reply.response.status < policy.minStatus || policy.bodylessStatuses.contains reply.response.status then
    -- A suppressed stream can be the request body. Scope cleanup closes it after the drain.
    return .ok { reply with stream := none }
  return .ok { reply with stream := some stream }

private def finishRequest (body : LimitedRequestBody) : Async Unit := do
  match ← body.drain with
  | .ok () => pure ()
  | .error failure => throw <| IO.userError failure.id

private def responseStream (scope : Scope) (request : LimitedRequestBody)
    (source : Http.Body.Any) : Async Http.Body.Any := do
  let output ← Http.Body.mkStream
  output.setKnownSize (← source.getKnownSize)
  let failed ← Mutex.new (none : Option IO.Error)
  let outputBody ← ScopedBody.own scope (Http.Body.Any.ofBody output)
  background do
    try
      let mut done := false
      while !done do
        scope.check
        match ← source.recv with
        | none => done := true
        | some chunk => output.send chunk
      finishRequest request
    catch error => failed.atomically (set (some error))
    finally
      source.close
      output.close
  let checked (chunk : Option Http.Chunk) : Async (Option Http.Chunk) := do
    if chunk.isNone then
      if let some error ← failed.atomically get then throw error
    return chunk
  return { outputBody with
    recv := do checked (← outputBody.recv)
    tryRecv := do
      match ← outputBody.tryRecv with
      | none => return none
      | some value => return some (← checked value)
    recvSelector := mapSelector outputBody.recvSelector checked
  }

private def process (options : Options) (handler : ApplicationHandler) (scope : Scope)
    (request : Http.Request Http.Body.Stream) : Async (Except Failure Reply) := do
  let result ← match handler with
  | .buffered handler => do
    let parsed ← readRequest scope request options.limits
    let .ok request := parsed | return parsed.map fun _ => Reply.full {}
    let authorized ← options.authorize scope request
    let .ok authority := authorized | return authorized.map fun _ => Reply.full {}
    scope.check
    ownReply scope options.limits (← handler scope authority request)
  | .streaming handler => do
    let parsed := requestMetadata request.line options.limits
    let .ok metadata := parsed | return parsed.map fun _ => Reply.full {}
    if let some ⟨size⟩ := (request.line.headers.get? .contentLength).bind Http.Header.ContentLength.parse then
      if size > options.limits.requestBytes then return .error .requestLimit
    if let some (.fixed size) ← request.body.getKnownSize then
      if size > options.limits.requestBytes then return .error .requestLimit
    let authorized ← options.authorize scope metadata
    let .ok authority := authorized | return authorized.map fun _ => Reply.full {}
    scope.check
    let body ← LimitedRequestBody.create scope (Http.Body.Any.ofBody request.body)
      options.limits.requestBytes
    let result ← try
      ownReply scope options.limits (← handler scope authority {
        method := metadata.method
        target := metadata.target
        headers := metadata.headers
        rawTarget := metadata.rawTarget
        body := Http.Body.Any.ofBody body
        maximumBytes := options.limits.requestBytes
      })
    catch error =>
      if let some failure ← body.failure then pure (.error failure) else throw error
    if let some failure ← body.failure then return .error failure
    scope.check
    if let .ok reply := result then
      if let some source := reply.stream then
        if metadata.method != "HEAD" then
          return .ok { reply with stream := some (← responseStream scope body source) }
    match ← body.drain with
    | .error failure => pure (.error failure)
    | .ok () => pure result
  scope.check
  return result

structure NativeHandler where
  options : Options
  handler : ApplicationHandler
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
