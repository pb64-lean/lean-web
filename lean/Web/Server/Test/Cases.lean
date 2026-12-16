import Server.ModelTheorems
import Server.Endpoint

namespace Web.Server.Test

private def successful (value : Except α β) : Bool :=
  match value with | .ok _ => true | .error _ => false

private def request (method target : String) (headers : Headers := []) : RawRequest :=
  { method, target, headers }

private def normalize (target : String) : String :=
  match (request "GET" target).validate with
  | .ok parsed => parsed.target.print
  | .error error => error.id

private def csrf (method : String) (headers : Headers) (cookie := true) (requiredOrigin := true) : String :=
  let authority : Authority := {
    session := some ⟨"person", ["read"], some "token"⟩,
    credential := if cookie then .cookie else .header }
  match (request method "/api/item" headers).validate with
  | .error error => error.id
  | .ok parsed => match (Security.mk "https://example.com" requiredOrigin).check authority parsed with
    | .ok () => "accepted"
    | .error error => error.id

private def endpointValue (target : String) (targetByteLimit : Nat) (clearRaw := false) : String :=
  let result : Except Failure Nat := do
    let description : Remote.Endpoint Nat Nat String := {
      path := "/api/item", method := .post,
      request := ⟨"input", 1, Codec.natString⟩,
      response := ⟨"output", 1, Codec.natString⟩,
      error := ⟨"error", 1, Codec.string⟩,
      targetByteLimit }
    let wire ← (description.prepare 7).mapError fun _ => Failure.configuration
    let raw : RawRequest := {
      method := wire.request.method
      target := target
      headers := [("content-type", wire.request.contentType)]
      body := wire.request.body }
    let parsed ← raw.validate
    endpointInput description {} (if clearRaw then { parsed with rawTarget := "" } else parsed)
  match result with
  | .ok value => toString value
  | .error error => error.id

private def challenge (value : String) : Bool :=
  successful ((Failure.unauthenticated value).toResponse.validate)

def cases : List (String × Bool) := [
  ("dot normalization", normalize "/a/%2e%2E/item?x=a+b" == "/item?x=a+b"),
  ("escaped delimiter", normalize "/a%2Fb" == "WEB_TARGET"),
  ("invalid UTF8", normalize "/%ED%A0%80" == "WEB_TARGET"),
  ("relative target", normalize "other" == "WEB_TARGET"),
  ("absolute target", normalize "https://example.com/" == "WEB_TARGET"),
  ("network target", normalize "//example.com/" == "WEB_TARGET"),
  ("target controls", normalize "/a\tb" == "WEB_TARGET"),
  ("encoded unicode", normalize "/%E2%98%83?x=%2B" == "/%E2%98%83?x=%2B"),
  ("endpoint canonical target bound", endpointValue "/api/item" 9 == "7"),
  ("endpoint escaped target bound", endpointValue "/api/%69tem" 9 == "WEB_TARGET"),
  ("endpoint dot target bound", endpointValue "/api/long/../item" 9 == "WEB_TARGET"),
  ("endpoint escaped target matching", endpointValue "/api/%69tem" 11 == "7"),
  ("endpoint dot target matching", endpointValue "/api/long/../item" 17 == "7"),
  ("endpoint different target", endpointValue "/api/other" 64 == "WEB_TARGET"),
  ("endpoint retained query", endpointValue "/api/item?unused=%2B" 64 == "WEB_TARGET"),
  ("endpoint constructed target fallback", endpointValue "/api/item" 9 true == "7"),
  ("duplicate authorization", !successful ((request "POST" "/" [("Authorization", "a"), ("authorization", "b")]).validate)),
  ("header injection", !successful ((request "GET" "/" [("x-value", "a\r\nx-other: b")]).validate)),
  ("body bound", !successful (({ request "POST" "/" with body := "abc".toUTF8 } : RawRequest).validate { requestBytes := 2 })),
  ("valid IPv6 origin", successful ((Security.mk "https://[::1]:8443" true).validate)),
  ("invalid origin port", !successful ((Security.mk "https://example.com:65536" true).validate)),
  ("origin excludes path", !successful ((Security.mk "https://example.com/" true).validate)),
  ("origin excludes query", !successful ((Security.mk "https://example.com?" true).validate)),
  ("origin excludes fragment", !successful ((Security.mk "https://example.com#" true).validate)),
  ("same origin cookie", csrf "POST" [("origin", "https://example.com")] == "accepted"),
  ("foreign origin cookie", csrf "POST" [("origin", "https://other.com")] == "WEB_CSRF"),
  ("missing origin cookie", csrf "POST" [] == "WEB_CSRF"),
  ("null origin cookie", csrf "POST" [("origin", "null")] == "WEB_CSRF"),
  ("cross site metadata", csrf "POST" [("origin", "https://example.com"), ("sec-fetch-site", "cross-site")] == "WEB_CSRF"),
  ("cookie safe read", csrf "GET" [] == "accepted"),
  ("header authentication", csrf "POST" [] false == "accepted"),
  ("explicit token fallback", csrf "POST" [("x-csrf-token", "token")] true false == "accepted"),
  ("token fallback absent", csrf "POST" [] true false == "WEB_CSRF"),
  ("token does not excuse origin", csrf "POST" [("origin", "https://other.com"), ("x-csrf-token", "token")] true false == "WEB_CSRF"),
  ("cookie secure defaults", match (SessionCookie.mk "__Host-web-session" "abc" .lax none).render with
    | .ok value => value == "__Host-web-session=abc; Path=/; Secure; HttpOnly; SameSite=Lax"
    | .error _ => false),
  ("cookie name restriction", !successful ((SessionCookie.mk "ordinary" "abc" .lax none).render)),
  ("cookie injection", !successful ((SessionCookie.mk "__Host-session" "x; Path=/other" .lax none).render)),
  ("no content on 204", !successful (({ status := 204, body := "x".toUTF8 } : Response).validate)),
  ("no content on 205", !successful (({ status := 205, body := "x".toUTF8 } : Response).validate)),
  ("no content on 304", !successful (({ status := 304, body := "x".toUTF8 } : Response).validate)),
  ("missing challenge", !successful (({ status := 401 } : Response).validate)),
  ("missing methods", !successful (({ status := 405 } : Response).validate)),
  ("authentication challenge", (Failure.unauthenticated "Basic realm=\"restricted\"").toResponse.headers.values
    "WWW-Authenticate" == ["Basic realm=\"restricted\""]),
  ("allowed methods", (Failure.method ["GET", "POST"]).toResponse.headers.values "Allow" == ["GET, POST"]),
  ("bare challenge", challenge "Bearer"),
  ("token68 challenge", challenge "Negotiate  aZ0-._~+/=="),
  ("challenge parameters", challenge "Digest realm=\"a,b=c\\\"d\", qop=auth, Basic realm=\"\""),
  ("unquoted realm", !challenge "Basic realm=private"),
  ("unquoted mixed-case realm", !challenge "Digest qop=auth, ReAlM=private"),
  ("spaces around parameter equals", !challenge "Digest realm=\"x\", qop = auth"),
  ("space before parameter equals", !challenge "Basic realm =\"private\""),
  ("tab after parameter equals", !challenge "Digest realm=\"x\", qop=\tauth"),
  ("invalid challenge", !challenge "Bearer\r\nX: y"),
  ("empty challenge", !challenge " "),
  ("invalid challenge scheme", !challenge ": realm=\"x\""),
  ("unterminated challenge", !challenge "Bearer realm=\"unterminated"),
  ("malformed optional challenge", !successful ((Response.mk 403
    [("WWW-Authenticate", "Bearer realm=\"unterminated")] .empty).validate)),
  ("escaped closing quote", !challenge "Bearer realm=\"a\\\""),
  ("trailing challenge text", !challenge "Bearer realm=\"x\"more"),
  ("invalid token68 padding", !challenge "Negotiate abc==d"),
  ("invalid token68 character", !challenge "Negotiate abc*"),
  ("missing parameter value", !challenge "Digest realm=\"x\", qop="),
  ("repeated challenge parameter", !challenge "Digest realm=\"x\", Realm=\"y\""),
  ("parameter after token68", !challenge "Negotiate abc==, qop=auth"),
  ("invalid second challenge", !challenge "Basic realm=\"ok\", :bad"),
  ("invalid method", !successful ((Failure.method ["GET", "bad method"]).toResponse.validate)),
  ("response framing owned", !successful (({ headers := [("content-length", "2")] } : Response).validate)),
  ("response bound", !successful (({ body := "abc".toUTF8 } : Response).validate { responseBytes := 2 })),
  ("script nonce policy", match contentSecurityPolicy (some "dGVzdC1ub25jZQ==") with
    | .ok value => value.contains "'nonce-dGVzdC1ub25jZQ=='" && !value.contains "'unsafe-inline'"
    | .error _ => false),
  ("browser resource policy", match contentSecurityPolicy with
    | .ok value => value.contains "img-src 'self' blob:" &&
      value.contains "media-src 'self' blob:" && value.contains "connect-src 'self' blob:" &&
      value.contains "object-src 'none'" && !value.contains "data:"
    | .error _ => false),
  ("script nonce rejects injection", !(contentSecurityPolicy (some "x'; script-src *")).isOk),
  ("script nonce rejects empty", !(contentSecurityPolicy (some "")).isOk),
  ("script nonce rejects interior padding", !(contentSecurityPolicy (some "x=y")).isOk),
  ("response defaults", match (Response.mk 200 [] .empty).validate with
    | .ok response => response.headers.values "x-content-type-options" == ["nosniff"] &&
      response.headers.values "cache-control" == ["no-store"] &&
      !(response.headers.values "content-security-policy").isEmpty
    | .error _ => false),
  ("internal public error", Failure.internal.toResponse.body == "{\"error\":\"WEB_SERVER_FAILURE\"}".toUTF8),
  ("explicit public caching", match ({ headers := [("cache-control", "public, max-age=3600")] } : Response).validate with
    | .ok response => response.headers.values "cache-control" == ["public, max-age=3600"]
    | .error _ => false)
]

def values : Array String := cases.toArray.map fun (name, success) => name ++ ":" ++ if success then "ok" else "failed"

end Web.Server.Test
