import Server.Types
import HttpLean.Validation
import HttpLean.Url
import Remote.Model

namespace Web.Server

def token (text : String) : Bool := HttpLean.Validation.token text

def headerValue (text : String) : Bool := HttpLean.Validation.headerValue text

def Headers.values (headers : Headers) (name : String) : List String :=
  HttpLean.Validation.values headers name

def Headers.single (headers : Headers) (name : String) : Except Failure (Option String) :=
  (HttpLean.Validation.single headers name).mapError fun _ => .headers

def Limits.validate (limits : Limits) : Except Failure Unit := do
  unless limits.requestBytes > 0 && limits.responseBytes > 0 && limits.target.bytes > 0 &&
      limits.headers > 0 && limits.headerBytes > 0 && limits.timeoutMs > 0 && limits.timeoutMs ≤ 2147483647 do
    throw .configuration

private def headersPolicy (limits : Limits) : HttpLean.Validation.HeadersPolicy := {
  maxCount := some limits.headers
  maxBytes := some limits.headerBytes
  singletons := ["host", "content-length", "content-type", "authorization", "cookie", "origin",
    "x-csrf-token", "idempotency-key", "sec-fetch-site"] }

def Headers.validate (headers : Headers) (limits : Limits) : Except Failure Unit :=
  (HttpLean.Validation.validateHeaders headers (headersPolicy limits)).mapError fun _ => .headers

private def challengeMembers (value : String) : Option (Array String) := do
  guard (headerValue value)
  let mut members := #[]
  let mut member := ""
  let mut quoted := false
  let mut escaped := false
  -- Keep the quotes but discard their contents so only unquoted commas and equals signs separate fields.
  for c in value.toList do
    if escaped then escaped := false
    else if c == '"' then
      quoted := !quoted
      member := member.push c
    else if quoted then escaped := c == '\\'
    else if c == ',' then
      members := members.push member.trimAscii.toString
      member := ""
    else member := member.push c
  guard (!quoted)
  return members.push member.trimAscii.toString

private def authParamName? (member : String) : Option String := do
  let [name, value] := member.splitOn "=" | none
  guard (token name)
  let name := name.toLower
  guard (value == "\"\"" || (name != "realm" && token value))
  return name

private def token68 (value : String) : Bool :=
  let chars := value.toList
  let body := chars.takeWhile (· != '=')
  !body.isEmpty && body.all (fun c => c.isAlphanum || "-._~+/".contains c) &&
    (chars.drop body.length).all (· == '=')

private def validChallenges (value : String) : Bool := Id.run do
  let some members := challengeMembers value | return false
  let mut parameters : List String := []
  for member in members do
    if let some name := authParamName? member then
      if parameters.isEmpty || parameters.contains name then return false
      parameters := name :: parameters
      continue
    let scheme := (member.takeWhile (· != ' ')).toString
    unless token scheme do return false
    let details := ((member.drop scheme.length).dropWhile (· == ' ')).toString
    parameters := []
    if details.isEmpty || token68 details then continue
    let some name := authParamName? details | return false
    parameters := [name]
  return true

def Headers.validForStatus (headers : Headers) (status : Nat) : Bool := Id.run do
  let challenges := headers.values "www-authenticate"
  unless challenges.all validChallenges do return false
  match status with
  | 401 => return !challenges.isEmpty
  | 405 =>
    let allowed := headers.values "allow"
    return !allowed.isEmpty && allowed.all fun value =>
      headerValue value && (value.trimAscii.isEmpty ||
        (value.splitOn ",").all (fun method => token method.trimAscii.toString))
  | _ => return true

def RawRequest.validate (raw : RawRequest) (limits : Limits := {}) : Except Failure Request := do
  limits.validate
  unless token raw.method do throw .method
  unless raw.target.startsWith "/" && !raw.target.startsWith "//" &&
      raw.target.toList.all (fun char => char.toNat > 32 && char.toNat != 127) do throw .target
  raw.headers.validate limits
  if raw.body.size > limits.requestBytes then throw .requestLimit
  let target ← (Route.Target.parse raw.target limits.target).mapError fun _ => Failure.target
  return ⟨raw.method, target, raw.headers, raw.body, raw.target⟩

def Request.wire (request : Request) : Except Failure Remote.WireRequest := do
  return {
    method := request.method, target := if request.rawTarget.isEmpty then request.target.print else request.rawTarget,
    contentType := (← request.headers.single "content-type").getD "",
    body := request.body,
    idempotencyKey := ← request.headers.single "idempotency-key" }

def Authority.authorize (authority : Authority) : Remote.Authentication → Remote.Authorization
  | .anonymous => .allow
  | .required permission => match authority.session with
    | none => .unauthenticated
    | some session => if session.permissions.contains permission then .allow else .forbidden

def safeMethod (method : String) : Bool := ["GET", "HEAD", "OPTIONS"].contains method

def Security.validate (security : Security) : Except Failure Unit :=
  (HttpLean.Url.parseOrigin security.origin).map (fun _ => ()) |>.mapError fun _ => .configuration

def Security.check (security : Security) (authority : Authority) (request : Request) : Except Failure Unit := do
  security.validate
  if safeMethod request.method || authority.credential != .cookie then return ()
  if (← request.headers.single "sec-fetch-site") == some "cross-site" then throw .csrf
  let origin ← request.headers.single "origin"
  if let some origin := origin then
    unless origin == security.origin do throw .csrf
  else if security.requireCookieOrigin then throw .csrf
  else
    let some expected := authority.session.bind (·.csrfToken) | throw .csrf
    unless !expected.isEmpty && (← request.headers.single "x-csrf-token") == some expected do throw .csrf

def SessionCookie.render (cookie : SessionCookie) : Except Failure String := do
  unless token cookie.name && cookie.name.startsWith "__Host-" && Remote.validKey cookie.value do throw .configuration
  let sameSite := match cookie.sameSite with
    | .strict => "Strict" | .lax => "Lax" | .none => "None"
  let age := match cookie.maxAgeSeconds with
    | none => "" | some seconds => "; Max-Age=" ++ toString seconds
  return cookie.name ++ "=" ++ cookie.value ++ "; Path=/; Secure; HttpOnly; SameSite=" ++ sameSite ++ age

def Failure.status : Failure → Nat
  | .method _ => 405
  | .requestLimit => 413
  | .mediaType => 415
  | .version => 409
  | .unauthenticated _ => 401
  | .forbidden | .csrf => 403
  | .timeout => 504
  | .cancelled => 503
  | .configuration | .responseLimit | .response | .internal => 500
  | .target | .headers | .payload | .idempotencyKey => 400

def Failure.id : Failure → String
  | .configuration | .responseLimit | .response | .internal => "WEB_SERVER_FAILURE"
  | .method _ => "WEB_METHOD"
  | .requestLimit => "WEB_REQUEST_LIMIT"
  | .unauthenticated _ => "WEB_UNAUTHENTICATED"
  | .forbidden => "WEB_FORBIDDEN"
  | .csrf => "WEB_CSRF"
  | .timeout => "WEB_TIMEOUT"
  | .cancelled => "WEB_CANCELLED"
  | .target => "WEB_TARGET"
  | .headers => "WEB_HEADERS"
  | .mediaType => "WEB_MEDIA_TYPE"
  | .payload => "WEB_PAYLOAD"
  | .idempotencyKey => "WEB_IDEMPOTENCY_KEY"
  | .version => "WEB_VERSION"

def fromRemoteRequest (failure : Remote.RequestFailure) (allowed : List String := [])
    (challenge : String := defaultChallenge) : Failure :=
  match failure with
  | .configuration _ => .configuration
  | .authorization .unauthenticated => .unauthenticated challenge
  | .authorization _ => .forbidden
  | .method => .method allowed
  | .target => .target
  | .mediaType => .mediaType
  | .idempotencyKey => .idempotencyKey
  | .decode error => if error.kind == .schemaMismatch then .version else .payload

def Failure.requiredHeaders : Failure → Headers
  | .unauthenticated challenge => [("www-authenticate", challenge)]
  | .method allowed => [("allow", String.intercalate ", " allowed)]
  | _ => []

def Failure.toResponse (failure : Failure) : Response :=
  if failure == .version then
    { status := Remote.requestVersionResponse.status,
      headers := [("content-type", Remote.requestVersionResponse.contentType), ("cache-control", "no-store")],
      body := Remote.requestVersionResponse.body }
  else
    { status := failure.status,
      headers := failure.requiredHeaders ++
        [("content-type", "application/json; charset=utf-8"), ("cache-control", "no-store")],
      body := ("{\"error\":\"" ++ failure.id ++ "\"}").toUTF8 }

def Response.ofWire (wire : Remote.WireResponse) : Response :=
  { status := wire.status, body := wire.body, headers := [("content-type", wire.contentType)] }

def Response.policy (limits : Limits) : HttpLean.Validation.ResponsePolicy := {
  headers := headersPolicy limits
  forbiddenHeaders := ["content-length", "transfer-encoding", "connection", "upgrade", "trailer", "keep-alive",
    "proxy-authenticate", "proxy-authorization"]
  maxBodyBytes := some limits.responseBytes }

def contentSecurityPolicy (scriptNonce : Option String := none) : Except Failure String := do
  let nonce ← match scriptNonce with
    | none => pure ""
    | some value =>
      let body := value.toList.takeWhile (· != '=')
      let padding := value.toList.drop body.length
      unless !body.isEmpty && body.all (fun character => character.toNat < 128 &&
          (character.isAlphanum || ['+', '/', '-', '_'].contains character)) &&
          padding.length ≤ 2 && padding.all (· == '=') do throw .configuration
      pure (" 'nonce-" ++ value ++ "'")
  return "default-src 'self'; script-src 'self' blob: 'wasm-unsafe-eval'" ++ nonce ++
    "; worker-src 'self' blob:; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"

def Response.validate (response : Response) (limits : Limits := {}) : Except Failure Response := do
  limits.validate
  let policy := Response.policy limits
  HttpLean.Validation.validateResponseHead response.status response.headers policy |>.mapError fun _ => Failure.response
  unless response.headers.validForStatus response.status do throw .response
  HttpLean.Validation.validateResponseBody response.status response.body.size policy |>.mapError fun
    | .bodyLimit => Failure.responseLimit
    | _ => Failure.response
  let mut headers := response.headers
  let csp ← contentSecurityPolicy
  for (name, value) in [("cache-control", "no-store"), ("x-content-type-options", "nosniff"), ("referrer-policy", "same-origin"),
      ("content-security-policy", csp)] do
    if (headers.values name).isEmpty then headers := headers ++ [(name, value)]
  return { response with headers }

end Web.Server
