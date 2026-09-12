import Remote.Remote

open Web Web.Remote

def endpoint : Endpoint Nat Nat String where
  path := "/api/counter"
  method := .post
  request := ⟨"input", 1, Codec.nat⟩
  response := ⟨"output", 1, Codec.nat⟩
  error := ⟨"problem", 1, Codec.string⟩

def check (condition : Bool) (message : String) : IO Unit := unless condition do throw (IO.userError message)

def rejected (value : Except α β) : Bool := match value with | .error _ => true | _ => false

private instance [BEq α] [BEq β] : BEq (Except α β) where
  beq left right := match left, right with
    | .ok left, .ok right => left == right
    | .error left, .error right => left == right
    | _, _ => false

def main : IO Unit := do
  let .ok operation := endpoint.prepare 9007199254740993 | throw (IO.userError "request preparation")
  check (endpoint.decodeRequest (fun _ => .allow) operation.request == .ok 9007199254740993) "request roundtrip"
  let get := { endpoint with method := .get }
  let .ok query := get.prepare 42 | throw (IO.userError "GET preparation")
  check (query.request.body.isEmpty && query.request.target.startsWith "/api/counter?request=") "GET body policy"
  check (get.decodeRequest (fun _ => .allow) query.request == .ok 42) "GET envelope"
  check (rejected (get.decodeRequest (fun _ => .allow) { query.request with target := query.request.target ++ "&request=x" })) "repeated query rejected"
  check (rejected (get.decodeRequest (fun _ => .allow) { query.request with target := query.request.target ++ "&unknown=x" })) "unknown query rejected"
  let .ok response := endpoint.successResponse 9007199254740993 | throw (IO.userError "response preparation")
  check (endpoint.decodeResponse response == .ok 9007199254740993) "response roundtrip"
  check (endpoint.decodeResponse requestVersionResponse == .error (.version .request)) "request version response"
  check (({ endpoint with errorStatuses := [] }).decodeResponse requestVersionResponse == .error (.version .request)) "protocol failure is independent of declared application errors"
  check (rejected (endpoint.decodeResponse { requestVersionResponse with body := "{}".toUTF8 })) "invalid protocol payload rejected"
  check (rejected (({ endpoint with responseLimits := { maxBytes := 1 } }).decodeResponse requestVersionResponse)) "protocol payload limit"
  check (endpoint.decodeResponse { response with status := 500 } == .error (.status 500)) "non-success excludes response codec"
  let .ok failure := endpoint.applicationResponse 422 "denied" | throw (IO.userError "error preparation")
  check (endpoint.decodeResponse failure == .error (.application 422 "denied")) "application response"
  check (rejected (endpoint.applicationResponse 200 "bad")) "application status cannot succeed"
  check (rejected (endpoint.decodeRequest (fun _ => .unauthenticated) { operation.request with body := "invalid".toUTF8 })) "authorization supplied outside wire"
  check (endpoint.decodeRequest (fun _ => .forbidden) operation.request == .error (.authorization .forbidden)) "authorization decision"
  check (rejected (({ endpoint with requestLimits := { maxBytes := 1 } }).decodeRequest (fun _ => .allow) operation.request)) "request bytes bounded"
  check (rejected (({ endpoint with method := .post, retry := .read 2 }).prepare 1)) "mutation read retries rejected"
  check (rejected (({ endpoint with retry := .keyed 2 }).prepare 1)) "mutation retry requires key"
  check (!(rejected (({ endpoint with retry := .keyed 2 }).prepare 1 (some "order-42")))) "explicit mutation key"
  for path in ["https://example.com/api", "//example.com/api", "/api#fragment", "/api?request=x", "/api/../counter", "/api\\counter"] do
    check (rejected (({ endpoint with path }).prepare 1)) ("invalid endpoint " ++ path)
  for contentType in ["text/plain", "application/jsonp", "application/json; charset=latin1", "application/json; charset=utf-8; charset=latin1"] do
    check (!isJson contentType) "media type policy"
