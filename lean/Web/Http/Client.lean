import Http.Types
import HttpLean.Validation
import Remote.Model
import Std.Http.Data.Request

namespace Web.Http

private def validTarget (target : String) : Bool :=
  !target.isEmpty && !target.contains '#' && !target.contains '\\' &&
    target.toList.all (fun char => char.toNat > 32 && char.toNat != 127) &&
    ((target.startsWith "/" && !target.startsWith "//") ||
      target.startsWith "http://" || target.startsWith "https://")

def Client.prepare (client : Client) (request : HttpLean.Request) : Except String Operation := do
  unless client.timeoutMs > 0 && client.timeoutMs ≤ 2147483647 do throw "Invalid HTTP timeout"
  unless client.responseByteLimit > 0 && client.requestByteLimit > 0 &&
      client.headerByteLimit > 0 && client.targetByteLimit > 0 do throw "Invalid HTTP byte limit"
  unless client.retry.attempts > 0 && client.retry.attempts ≤ 5 do throw "Invalid HTTP retry count"
  unless HttpLean.Validation.token request.method do throw "Invalid HTTP method"
  let method := request.method.toUpper
  if ["CONNECT", "TRACE", "TRACK"].contains method then throw "HTTP method is unavailable in browsers"
  unless validTarget request.url && request.url.utf8ByteSize ≤ client.targetByteLimit do
    throw "Invalid HTTP request target"
  if request.body.size > client.requestByteLimit then throw "HTTP request bytes exceed the client limit"
  if ["GET", "HEAD"].contains method && !request.body.isEmpty then throw "HTTP method does not allow a body"
  (HttpLean.Validation.validateHeaders request.headers.toList
    { maxBytes := some client.headerByteLimit }).mapError fun _ => "Invalid HTTP headers"
  let keys := HttpLean.Validation.values request.headers.toList "idempotency-key"
  let readMethod := ["GET", "HEAD", "OPTIONS"].contains method
  match client.retry with
  | .never => pure ()
  | .read _ => unless readMethod do throw "HTTP read retry requires a read method"
  | .keyed _ =>
    if readMethod then throw "HTTP keyed retry requires a mutation"
    match keys with
    | [key] => unless Remote.validKey key do throw "Invalid HTTP idempotency key"
    | _ => throw "HTTP keyed retry requires one idempotency key"
  if keys.length > 1 then throw "Repeated HTTP idempotency key"
  match client.authentication with
  | .anonymous => pure ()
  | .required permission => if permission.isEmpty then throw "HTTP authentication permission is empty"
  return { request, client }

def Client.send (client : Client) (request : HttpLean.Request) :
    Task effects (Except Remote.TransportFailure HttpLean.Response) :=
  match client.prepare request with
  | .error message => .pure (.error (.policy message))
  | .ok operation => Task.perform operation

/-- Fetch selects the HTTP version; request extensions stay on the Lean side. -/
def requestOfStd (request : Std.Http.Request ByteArray) : Except String HttpLean.Request := do
  let target ← match request.line.uri with
    | .originForm path query =>
      unless path.absolute do throw "HTTP request path must be absolute"
      pure (toString path ++ (query.map (fun value => "?" ++ value.toRawString)).getD "")
    | .absoluteForm uri => pure (toString uri)
    | .authorityForm _ | .asteriskForm => throw "HTTP request target is unavailable in browsers"
  return {
    method := toString request.line.method
    url := target
    headers := request.line.headers.toArray.map (fun (name, value) => (name.value, value.value))
    body := request.body }

def Client.sendStd (client : Client) (request : Std.Http.Request ByteArray) :
    Task effects (Except Remote.TransportFailure HttpLean.Response) :=
  match requestOfStd request with
  | .error message => .pure (.error (.policy message))
  | .ok request => client.send request

end Web.Http
