import Server.Model

namespace Web.Server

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

end Web.Server
