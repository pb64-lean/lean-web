import Server.Model
import Core.Task

namespace Web.Server

abbrev TaskHandler (effects : EffectSig) :=
  Authority → Request → Task effects (Except Failure Response)

def endpointInput (description : Remote.Endpoint Input Output ApplicationError)
    (authority : Authority) (request : Request) : Except Failure Input := do
  let wire ← request.wire
  description.decodeRequest authority.authorize wire |>.mapError fromRemoteRequest

def endpointResponse (description : Remote.Endpoint Input Output ApplicationError)
    (result : Except (Nat × ApplicationError) Output) : Except Failure Response :=
  match result with
  | .ok value => (description.successResponse value).map Response.ofWire |>.mapError fun _ => .response
  | .error (status, value) =>
      (description.applicationResponse status value).map Response.ofWire |>.mapError fun _ => .response

def endpointTask (description : Remote.Endpoint Input Output ApplicationError)
    (run : Authority → Input → Task effects (Except (Nat × ApplicationError) Output)) : TaskHandler effects :=
  fun authority request => do
    match endpointInput description authority request with
    | .error error => return .error error
    | .ok input => return endpointResponse description (← run authority input)

end Web.Server
