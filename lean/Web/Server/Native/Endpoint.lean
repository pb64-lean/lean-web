import Server.Native.Handler

namespace Web.Server.Native

open Std Async

def endpoint (description : Remote.Endpoint Input Output ApplicationError)
    (run : Scope → Authority → Input → Async (Except (Nat × ApplicationError) Output)) : Handler :=
  fun scope authority request => do
    let wire := request.wire
    let .ok wire := wire | return wire.map fun _ => Reply.full {}
    let decoded := description.decodeRequest authority.authorize wire
    let mapped := decoded.mapError fromRemoteRequest
    let .ok input := mapped | return mapped.map fun _ => Reply.full {}
    let task ← (run scope authority input).asTask
    let result ← Selectable.one #[
      .case (taskSelector task) (fun value => pure (some value)),
      .case (← Selector.sleep ⟨Int.ofNat description.timeoutMs⟩) (fun _ => do scope.close .timeout; pure none),
      .case scope.context.doneSelector (fun _ => pure none)]
    match result with
    | none => return .error (if (← scope.reason) == some .timeout then .timeout else .cancelled)
    | some (.ok output) =>
      match description.successResponse output with
      | .ok response => return .ok (.full (.ofWire response))
      | .error _ => return .error .response
    | some (.error (status, error)) =>
      match description.applicationResponse status error with
      | .ok response => return .ok (.full (.ofWire response))
      | .error _ => return .error .response

end Web.Server.Native
