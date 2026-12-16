import Server.Native.Handler
import Server.Endpoint

namespace Web.Server.Native

open Std Async

def endpoint (description : Remote.Endpoint Input Output ApplicationError)
    (run : Scope → Authority → Input → Async (Except (Nat × ApplicationError) Output)) : Handler :=
  fun scope authority request => do
    let input ← match endpointInput description authority request with
      | .ok input => pure input
      | .error failure => return .error failure
    let task ← (run scope authority input).asTask
    let result ← Selectable.one #[
      .case (taskSelector task) (fun value => pure (some value)),
      .case (← Selector.sleep ⟨Int.ofNat description.timeoutMs⟩) (fun _ => do scope.close .timeout; pure none),
      .case scope.context.doneSelector (fun _ => pure none)]
    match result with
    | none => return .error (if (← scope.reason) == some .timeout then .timeout else .cancelled)
    | some result => return (endpointResponse description result authority.challenge).map Reply.full

end Web.Server.Native
