import Remote.Types
import Route.Encoding

namespace Web.Remote

def isSuccess (status : Nat) : Bool := 200 ≤ status && status < 300

def isJson (contentType : String) : Bool :=
  let pieces := contentType.splitOn ";" |>.map (fun part => part.trimAscii.toString.toLower)
  match pieces with
  | ["application/json"] => true
  | ["application/json", "charset=utf-8"] => true
  | ["application/json", "charset=\"utf-8\""] => true
  | _ => false

def validKey (key : String) : Bool :=
  !key.isEmpty && key.utf8ByteSize ≤ 128 && key.toList.all (fun char =>
    ('a' ≤ char && char ≤ 'z') || ('A' ≤ char && char ≤ 'Z') ||
    ('0' ≤ char && char ≤ '9') || char == '-' || char == '_' || char == '.')

def Endpoint.validate (endpoint : Endpoint Request Response ApplicationError) : Except String Unit := do
  let .ok target := Route.Target.parse endpoint.path | throw "invalid endpoint path"
  unless target.query.isEmpty && target.print == endpoint.path do throw "endpoint path must be canonical and contain no query"
  unless endpoint.path.startsWith "/" && !endpoint.path.startsWith "//" do throw "endpoint path must be origin-relative"
  unless endpoint.request.name != "" && endpoint.response.name != "" && endpoint.error.name != "" do throw "schema names must be nonempty"
  unless endpoint.timeoutMs > 0 && endpoint.timeoutMs ≤ 2147483647 do throw "invalid timeout"
  unless endpoint.targetByteLimit > 0 && endpoint.requestLimits.maxBytes > 0 && endpoint.responseLimits.maxBytes > 0 do throw "invalid byte limit"
  unless endpoint.retry.attempts > 0 && endpoint.retry.attempts ≤ 5 do throw "retry attempts must be between one and five"
  match endpoint.retry with
  | .read _ => unless endpoint.method == .get do throw "read retry requires GET"
  | .keyed _ => if endpoint.method == .get then throw "keyed retry requires a mutation"
  | .never => pure ()
  for status in endpoint.errorStatuses do
    unless 400 ≤ status && status < 600 do throw "application error status must be 4xx or 5xx"
  if endpoint.errorStatuses.eraseDups.length != endpoint.errorStatuses.length then throw "duplicate application error status"
  match endpoint.authentication with
  | .required permission => if permission.isEmpty then throw "authentication permission must be nonempty"
  | .anonymous => pure ()

def Endpoint.acceptsKey (endpoint : Endpoint Request Response ApplicationError) (key : Option String) : Bool :=
  match endpoint.retry, key with
  | .keyed _, some value => validKey value
  | .keyed _, none => false
  | _, none => true
  | _, some _ => false

def Endpoint.prepare (endpoint : Endpoint Request Response ApplicationError) (request : Request)
    (key : Option String := none) : Except (Failure ApplicationError) Operation := do
  endpoint.validate.mapError Failure.configuration
  unless endpoint.acceptsKey key do throw (.configuration "invalid or unexpected idempotency key")
  let text ← (endpoint.request.encode request endpoint.requestLimits).mapError Failure.encode
  let target := if endpoint.method == .get then endpoint.path ++ "?request=" ++ Route.encodeQueryComponent text else endpoint.path
  if target.utf8ByteSize > endpoint.targetByteLimit then throw (.configuration "request target exceeds byte limit")
  let wire : WireRequest := {
    method := endpoint.method.text, target,
    contentType := if endpoint.method == .get then "" else "application/json; charset=utf-8",
    body := if endpoint.method == .get then ByteArray.empty else text.toUTF8,
    idempotencyKey := key }
  return ⟨wire, endpoint.authentication, endpoint.timeoutMs, endpoint.cancellation, endpoint.retry,
    endpoint.responseLimits.maxBytes, endpoint.targetByteLimit⟩

def Endpoint.decodeRequest (endpoint : Endpoint Request Response ApplicationError)
    (authorize : Authentication → Authorization) (request : WireRequest) : Except RequestFailure Request := do
  endpoint.validate.mapError RequestFailure.configuration
  let decision := authorize endpoint.authentication
  unless decision == .allow do throw (.authorization decision)
  unless request.method == endpoint.method.text do throw .method
  unless endpoint.acceptsKey request.idempotencyKey do throw .idempotencyKey
  if request.target.utf8ByteSize > endpoint.targetByteLimit then throw .target
  if request.body.size > endpoint.requestLimits.maxBytes then throw (.decode { kind := .byteLimit })
  let .ok target := Route.Target.parse request.target { bytes := endpoint.targetByteLimit } | throw .target
  unless ({ target with query := [] } : Route.Target).print == endpoint.path do throw .target
  let bytes ← if endpoint.method == .get then do
      unless request.body.isEmpty && request.contentType.isEmpty do throw .mediaType
      match target.query with
      | [("request", text)] => pure text.toUTF8
      | _ => throw .target
    else do
      unless target.query.isEmpty do throw .target
      unless isJson request.contentType do throw .mediaType
      pure request.body
  (Codec.decodeUtf8 endpoint.request.envelope bytes endpoint.requestLimits).mapError RequestFailure.decode

def decodeFailure (phase : Phase) (error : Codec.Error) : Failure ApplicationError :=
  if error.kind == .schemaMismatch then .version phase else .decode phase error

def Endpoint.decodeApplicationResponse (endpoint : Endpoint Request Response ApplicationError)
    (response : WireResponse) : Except (Failure ApplicationError) Response :=
  if isSuccess response.status then do
    unless isJson response.contentType do throw (.mediaType response.status)
    (Codec.decodeUtf8 endpoint.response.envelope response.body endpoint.responseLimits).mapError (decodeFailure .response)
  else if endpoint.errorStatuses.contains response.status then do
    unless isJson response.contentType do throw (.mediaType response.status)
    let error ← (Codec.decodeUtf8 endpoint.error.envelope response.body endpoint.responseLimits).mapError (decodeFailure .application)
    throw (.application response.status error)
  else .error (.status response.status)

def protocolSchema : Codec.Schema String := ⟨"web.remote.failure", 1, Codec.string⟩

def isProtocolResponse (response : WireResponse) : Bool :=
  response.status == 409 &&
    response.contentType.trimAscii.toString.toLower == "application/vnd.lean-web.error+json"

def protocolFailure (response : WireResponse) (limits : Codec.Limits) : Failure ApplicationError :=
  match Codec.decodeUtf8 protocolSchema.envelope response.body limits with
  | .ok "request-version" => .version .request
  | .ok _ => .decode .request { kind := .invalidValue "unknown remote failure" }
  | .error error => decodeFailure .request error

def requestVersionResponse : WireResponse :=
  ⟨409, "application/vnd.lean-web.error+json",
    "{\"schema\":\"web.remote.failure\",\"version\":\"1\",\"value\":\"request-version\"}".toUTF8⟩

def Endpoint.decodeResponse (endpoint : Endpoint Request Response ApplicationError)
    (response : WireResponse) : Except (Failure ApplicationError) Response :=
  if isProtocolResponse response then .error (protocolFailure response endpoint.responseLimits)
  else endpoint.decodeApplicationResponse response

def Endpoint.successResponse (endpoint : Endpoint Request Response ApplicationError)
    (value : Response) : Except Codec.Error WireResponse := do
  let text ← endpoint.response.encode value endpoint.responseLimits
  return ⟨200, "application/json; charset=utf-8", text.toUTF8⟩

def Endpoint.applicationResponse (endpoint : Endpoint Request Response ApplicationError)
    (status : Nat) (value : ApplicationError) : Except (Failure ApplicationError) WireResponse := do
  unless endpoint.errorStatuses.contains status do throw (.configuration "undeclared application status")
  let text ← (endpoint.error.encode value endpoint.responseLimits).mapError Failure.encode
  return ⟨status, "application/json; charset=utf-8", text.toUTF8⟩

def call (endpoint : Endpoint Request Response ApplicationError) (request : Request)
    (key : Option String := none) : Task effects (Except (Failure ApplicationError) Response) :=
  match endpoint.prepare request key with
  | .error error => .pure (.error error)
  | .ok operation => do
    match ← Task.perform (effects := effects) operation with
    | .error error => return .error (.transport error)
    | .ok response => return endpoint.decodeResponse response

end Web.Remote
