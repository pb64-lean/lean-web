import Server.Native.Scope
import Server.Native.Selector
import Std.Http.Data.Body

namespace Web.Server.Native

open Std Async

structure ScopedBody where
  scope : Scope
  body : Http.Body.Any
  limit : Nat
  private consumed : Mutex Nat

namespace ScopedBody

def own (scope : Scope) (body : Http.Body.Any) : Async Http.Body.Any := do
  let released ← Mutex.new false
  let close : Async Unit := do
    let first ← released.atomically do
      let value ← get
      set true
      return !value
    if first then body.close
  let release ← scope.acquire close.block
  return { body with close := release }

def new (scope : Scope) (body : Http.Body.Any) (limit : Nat) : Async ScopedBody := do
  return { scope, body, limit, consumed := ← Mutex.new 0 }

private def finish (body : ScopedBody) (fallback : CloseReason) : IO Unit := do
  -- HTTP may close the body before the scope's cancellation watcher runs.
  let reason ← body.scope.context.getCancellationReason
  body.scope.close (match reason with
    | some .deadline => .timeout
    | some .shutdown => .shutdown
    | some (.custom "peer-disconnected") => .disconnected
    | some _ => .cancelled
    | none => fallback)

private def consume (body : ScopedBody) (chunk : Option Http.Chunk) : Async (Option Http.Chunk) := do
  if let some reason ← body.scope.reason then
    if reason == .completed then return none
    throw <| IO.userError "WEB_CANCELLED"
  match chunk with
  | none =>
    body.finish .completed
    return none
  | some chunk =>
    let size ← body.consumed.atomically do
      modify (· + chunk.data.size)
      get
    if size > body.limit then
      body.finish .failed
      throw <| IO.userError "WEB_RESPONSE_LIMIT"
    return some chunk

private def guard (body : ScopedBody) (action : Async α) : Async α := do
  try action catch error =>
    body.finish .failed
    throw error

def recv (body : ScopedBody) : Async (Option Http.Chunk) :=
  body.guard do body.consume (← body.body.recv)

def tryRecv (body : ScopedBody) : Async (Option (Option Http.Chunk)) := body.guard do
  match ← body.body.tryRecv with
  | none => return none
  | some chunk => return some (← body.consume chunk)

def close (body : ScopedBody) : Async Unit := body.finish .completed

def recvSelector (body : ScopedBody) : Selector (Option Http.Chunk) :=
  mapSelector body.body.recvSelector (fun value => body.guard (body.consume value))

instance : Http.Body ScopedBody where
  recv := ScopedBody.recv
  close := ScopedBody.close
  isClosed body := body.scope.isClosed
  recvSelector := ScopedBody.recvSelector
  tryRecv := ScopedBody.tryRecv
  getKnownSize body := do
    body.scope.check
    body.body.getKnownSize
  setKnownSize body size := body.body.setKnownSize size

end ScopedBody
end Web.Server.Native
