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

private def validOrigin (origin : String) : Bool :=
  let authority := if origin.startsWith "https://" then origin.drop 8
    else if origin.startsWith "http://" then origin.drop 7 else ""
  !authority.isEmpty && !authority.contains '/' && !authority.contains '?' &&
    !authority.contains '#' && !authority.contains '@'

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
  match client.originPolicy with
  | .sameOrigin | .any => pure ()
  | .allowed origins =>
      unless origins.size > 0 && origins.size ≤ 64 &&
          origins.all validOrigin && origins.toList.Nodup do
        throw "Invalid HTTP allowed origins"
  if client.redirect == .follow && client.originPolicy != .any then
    throw "HTTP redirect follow requires an unrestricted origin policy"
  return { request, client }

def Client.send (client : Client) (request : HttpLean.Request) :
    Task effects (Except Remote.TransportFailure Response) :=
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
    Task effects (Except Remote.TransportFailure Response) :=
  match requestOfStd request with
  | .error message => .pure (.error (.policy message))
  | .ok request => client.send request

def Client.open (client : Client) (request : HttpLean.Request) :
    Task streamingEffects (Except Remote.TransportFailure Transaction) :=
  if client.retry != .never then
    .pure (.error (.policy "HTTP transactions do not support replay retries"))
  else match client.prepare request with
    | .error message => .pure (.error (.policy message))
    | .ok operation => Task.perform (effects := streamingEffects) (.open operation)

def Client.openStreaming (client : Client) (request : HttpLean.Request)
    (expectedBytes : Option Nat := none) :
    Task streamingEffects (Except Remote.TransportFailure Transaction) :=
  if !request.body.isEmpty then
    .pure (.error (.policy "Streaming HTTP requests must start with an empty buffered body"))
  else if expectedBytes.any (· > client.requestByteLimit) then
    .pure (.error (.limit s!"HTTP request exceeds {client.requestByteLimit} bytes"))
  else if ["GET", "HEAD"].contains request.method.toUpper then
    .pure (.error (.policy "Streaming request bodies require a method other than GET or HEAD"))
  else if client.retry != .never then
    .pure (.error (.policy "HTTP transactions do not support replay retries"))
  else
    match client.prepare request with
    | .error message => .pure (.error (.policy message))
    | .ok operation => Task.perform (effects := streamingEffects) (.openStreaming operation expectedBytes)

def Transaction.write (transaction : Transaction) (chunk : ByteArray) :
    Task streamingEffects (Except Remote.TransportFailure Unit) :=
  Task.perform (effects := streamingEffects) (.write transaction chunk)

def Transaction.finish (transaction : Transaction) :
    Task streamingEffects (Except Remote.TransportFailure ResponseHead) :=
  Task.perform (effects := streamingEffects) (.finish transaction)

def Transaction.read (transaction : Transaction) (maximumBytes : Nat) :
    Task streamingEffects (Except Remote.TransportFailure (Option ByteArray)) :=
  if maximumBytes == 0 then .pure (.error (.policy "HTTP stream read limit must be positive"))
  else Task.perform (effects := streamingEffects) (.read transaction maximumBytes)

def Transaction.close (transaction : Transaction) :
    Task streamingEffects (Except Remote.TransportFailure Unit) :=
  Task.perform (effects := streamingEffects) (.close transaction)

end Web.Http
