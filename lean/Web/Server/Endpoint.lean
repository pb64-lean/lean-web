import Server.Model

namespace Web.Server

def endpointInput (description : Remote.Endpoint Input Output ApplicationError)
    (authority : Authority) (request : Request) : Except Failure Input := do
  let wire ← request.wire
  description.decodeRequest authority.authorize wire |>.mapError fun failure =>
    fromRemoteRequest failure [description.method.text] authority.challenge

def endpointResponse (description : Remote.Endpoint Input Output ApplicationError)
    (result : Except (Nat × ApplicationError) Output) (challenge : String := defaultChallenge) :
    Except Failure Response :=
  match result with
  | .ok value => (description.successResponse value).map Response.ofWire |>.mapError fun _ => .response
  | .error (status, value) => do
    let wire ← (description.applicationResponse status value).mapError fun _ => Failure.response
    let response := Response.ofWire wire
    let headers := match status with
      | 401 => (Failure.unauthenticated challenge).requiredHeaders
      | 405 => (Failure.method [description.method.text]).requiredHeaders
      | _ => []
    return { response with headers := headers ++ response.headers }

end Web.Server
