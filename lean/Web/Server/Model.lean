import Server.Types
import Remote.Model

namespace Web.Server

def token (text : String) : Bool :=
  !text.isEmpty && text.toList.all (fun char =>
    ('a' ≤ char && char ≤ 'z') || ('A' ≤ char && char ≤ 'Z') ||
    ('0' ≤ char && char ≤ '9') || "!#$%&'*+-.^_`|~".contains char)

def headerValue (text : String) : Bool :=
  text.toList.all (fun char => char == '\t' || (char.toNat ≥ 32 && char.toNat != 127))

def Headers.values (headers : Headers) (name : String) : List String :=
  headers.filterMap fun (key, value) => if key.toLower == name.toLower then some value else none

def Headers.single (headers : Headers) (name : String) : Except Failure (Option String) :=
  match headers.values name with
  | [] => .ok none
  | [value] => .ok (some value)
  | _ => .error .headers

def Limits.validate (limits : Limits) : Except Failure Unit := do
  unless limits.requestBytes > 0 && limits.responseBytes > 0 && limits.target.bytes > 0 &&
      limits.headers > 0 && limits.headerBytes > 0 && limits.timeoutMs > 0 && limits.timeoutMs ≤ 2147483647 do
    throw .configuration

def Headers.validate (headers : Headers) (limits : Limits) : Except Failure Unit := do
  if headers.length > limits.headers ||
      headers.foldl (fun total (key, value) => total + key.utf8ByteSize + value.utf8ByteSize + 4) 0 > limits.headerBytes then
    throw .headers
  unless headers.all (fun (key, value) => token key && headerValue value) do throw .headers
  for name in ["host", "content-length", "content-type", "authorization", "cookie", "origin",
      "x-csrf-token", "idempotency-key", "sec-fetch-site"] do
    let _ ← headers.single name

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

def Security.validate (security : Security) : Except Failure Unit := do
  let prefixLength := if security.origin.startsWith "https://" then 8
    else if security.origin.startsWith "http://" then 7 else 0
  let authority := String.ofList (security.origin.toList.drop prefixLength)
  unless prefixLength > 0 && !authority.isEmpty && authority.toList.all (fun char =>
      char.toNat > 32 && char.toNat < 127 && !"/\\?#@".contains char) do throw .configuration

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
  | .method => 405
  | .requestLimit => 413
  | .mediaType => 415
  | .version => 409
  | .unauthenticated => 401
  | .forbidden | .csrf => 403
  | .timeout => 504
  | .cancelled => 503
  | .configuration | .responseLimit | .response | .internal => 500
  | .target | .headers | .payload | .idempotencyKey => 400

def Failure.id : Failure → String
  | .configuration | .responseLimit | .response | .internal => "WEB_SERVER_FAILURE"
  | .method => "WEB_METHOD"
  | .requestLimit => "WEB_REQUEST_LIMIT"
  | .unauthenticated => "WEB_UNAUTHENTICATED"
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

def fromRemoteRequest : Remote.RequestFailure → Failure
  | .configuration _ => .configuration
  | .authorization .unauthenticated => .unauthenticated
  | .authorization _ => .forbidden
  | .method => .method
  | .target => .target
  | .mediaType => .mediaType
  | .idempotencyKey => .idempotencyKey
  | .decode error => if error.kind == .schemaMismatch then .version else .payload

def Failure.toResponse (failure : Failure) : Response :=
  if failure == .version then
    { status := Remote.requestVersionResponse.status,
      headers := [("content-type", Remote.requestVersionResponse.contentType), ("cache-control", "no-store")],
      body := Remote.requestVersionResponse.body }
  else
    { status := failure.status,
      headers := [("content-type", "application/json; charset=utf-8"), ("cache-control", "no-store")],
      body := ("{\"error\":\"" ++ failure.id ++ "\"}").toUTF8 }

def Response.ofWire (wire : Remote.WireResponse) : Response :=
  { status := wire.status, body := wire.body, headers := [("content-type", wire.contentType)] }

def Response.validate (response : Response) (limits : Limits := {}) : Except Failure Response := do
  limits.validate
  unless response.status ≥ 200 && response.status < 600 do throw .response
  if response.body.size > limits.responseBytes then throw .responseLimit
  response.headers.validate limits |>.mapError fun _ => Failure.response
  for (name, _) in response.headers do
    if ["content-length", "transfer-encoding", "connection", "upgrade", "trailer", "keep-alive",
        "proxy-authenticate", "proxy-authorization"].contains name.toLower then throw .response
  if [204, 205, 304].contains response.status && !response.body.isEmpty then throw .response
  let mut headers := response.headers
  for (name, value) in [("cache-control", "no-store"), ("x-content-type-options", "nosniff"), ("referrer-policy", "same-origin"),
      ("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")] do
    if (headers.values name).isEmpty then headers := headers ++ [(name, value)]
  return { response with headers }

end Web.Server
