import Http.Http
import Wasm.Effect

namespace Web.Wasm.Http

private def headers (values : HttpLean.Headers) : Except String Std.Http.Headers := do
  let mut result := Std.Http.Headers.empty
  for (name, value) in values do
    let some name := Std.Http.Header.Name.ofString? name
      | throw "HTTP request contains an invalid header name"
    let some value := Std.Http.Header.Value.ofString? value
      | throw "HTTP request contains an invalid header value"
    result := result.insert name value
  return result

private def retry : Remote.Retry → LeanWasm.Browser.FetchRetryMode
  | .never => .never
  | .read _ => .read
  | .keyed _ => .keyed

private def fetchRequest (operation : Web.Http.Operation)
    (body : LeanWasm.Browser.FetchBody) : Except String LeanWasm.Browser.FetchRequest := do
  let _ ← operation.client.prepare operation.request
  let client := operation.client
  unless client.requestByteLimit ≤ 9007199254740991 &&
      client.responseByteLimit ≤ 9007199254740991 && client.headerByteLimit ≤ 9007199254740991 do
    throw "HTTP byte limits exceed the browser integer range"
  return {
    url := operation.request.url
    method := some operation.request.method
    request := {
      line := {
        method := (Std.Http.Method.ofString? operation.request.method).getD .get
        version := .v11
        headers := ← headers operation.request.headers
      }
      body
    }
    authentication := match client.authentication with
      | .anonymous => .anonymous
      | .required permission => .required permission
    credentials := match client.credentials with
      | .omit => .omit | .sameOrigin => .sameOrigin | .include => .include
    redirect := match client.redirect with
      | .follow => .follow | .error => .error | .manual => .manual
    originPolicy := match client.originPolicy with
      | .sameOrigin => .sameOrigin | .allowed origins => .allowed origins | .any => .any
    limits := {
      requestBytes := client.requestByteLimit.toUInt64
      responseBytes := client.responseByteLimit.toUInt64
      headerBytes := client.headerByteLimit.toUInt64
    }
    policy := some {
      timeoutMs := client.timeoutMs.toUInt64
      cancellation := .abort
      retry := retry client.retry
      attempts := client.retry.attempts.toUInt32
    }
  }

def hostCall (operation : Web.Http.Operation) : Except String LeanWasm.Browser.HostCall := do
  return .fetch (← fetchRequest operation (.buffered operation.request.body))

private def transportFailure (error : LeanWasm.Browser.HostError) : Remote.TransportFailure :=
  match error.code with
  | .cancelled | .disposed => .cancelled
  | .timeout => .timeout
  | .network => .network error.message
  | .limit => .limit error.message
  | .malformed | .unavailable | .invalidHandle => .policy error.message
  | .hostException => .network error.message

private def responseHead (response : LeanWasm.Browser.FetchResponseHead) : Web.Http.ResponseHead := {
  url := response.url
  status := match response.status with | .filtered => 0 | .http value => value.toCode.toNat
  statusText := response.statusText
  responseType := match response.responseType with
    | .basic => .basic | .cors => .cors | .default => .default
    | .error => .error | .opaque => .opaque | .opaqueRedirect => .opaqueRedirect
  headers := response.headers.toArray.map fun (name, value) => (toString name, toString value)
}

def outcome (operation : Web.Http.Operation) : LeanWasm.Browser.HostCompletion →
    Except String (Web.Http.effects.Outcome operation)
  | .failure _ error => .ok (.error (transportFailure error))
  | .success _ (.fetchResponse response) =>
      if response.body.size > operation.client.responseByteLimit then
        .ok (.error (.responseLimit operation.client.responseByteLimit))
      else
        .ok (.ok { responseHead response.toFetchResponseHead with body := response.body })
  | .success _ _ => .error "HTTP effect received a non-fetch completion"

def interpreter : EffectInterpreter Web.Http.effects where
  task operation := return {
    call := ← hostCall operation
    complete := outcome operation
  }
  subscription _ := throw "HTTP effects do not define subscriptions"

private def handle (transaction : Web.Http.Transaction) : LeanWasm.Browser.Handle :=
  { slot := transaction.slot, generation := transaction.generation }

def streamingHostCall : Web.Http.StreamingOperation → Except String LeanWasm.Browser.HostCall
  | .open operation => do
      unless operation.client.retry == .never do throw "HTTP transactions do not support replay retries"
      return .fetchOpen (← fetchRequest operation (.buffered operation.request.body))
  | .openStreaming operation expectedBytes => do
      unless operation.client.retry == .never do throw "HTTP transactions do not support replay retries"
      unless operation.request.body.isEmpty do throw "Streaming uploads require an empty buffered body"
      if expectedBytes.any (· > operation.client.requestByteLimit) then
        throw "Streaming upload size exceeds the request limit"
      return .fetchOpen (← fetchRequest operation (.stream (expectedBytes.map Nat.toUInt64)))
  | .write transaction chunk => pure (.fetchWrite (handle transaction) chunk)
  | .finish transaction => pure (.fetchFinish (handle transaction))
  | .read transaction maximumBytes => do
      unless maximumBytes > 0 && maximumBytes ≤ 9007199254740991 do
        throw "HTTP stream read limit is outside the browser integer range"
      return .fetchRead (handle transaction) maximumBytes.toUInt64
  | .close transaction => pure (.fetchClose (handle transaction))

private def streamingSuccess : (operation : Web.Http.StreamingOperation) →
    LeanWasm.Browser.HostValue → Except String (Web.Http.streamingEffects.Result operation)
  | .open _, .handle value | .openStreaming .., .handle value =>
      pure { slot := value.slot, generation := value.generation }
  | .write .., .unit | .close .., .unit => pure ()
  | .finish _, .fetchResponseHead value => pure (responseHead value)
  | .read .., .unit => pure none
  | .read .., .bytes value => pure (some value)
  | _, _ => throw "HTTP transaction received an incompatible host value"

def streamingOutcome (operation : Web.Http.StreamingOperation) :
    LeanWasm.Browser.HostCompletion → Except String (Web.Http.streamingEffects.Outcome operation)
  | .failure _ error => pure (.error (transportFailure error))
  | .success _ value => return .ok (← streamingSuccess operation value)

def streamingInterpreter : EffectInterpreter Web.Http.streamingEffects where
  task operation := return {
    call := ← streamingHostCall operation
    complete := streamingOutcome operation
  }
  subscription _ := throw "HTTP transactions do not define subscriptions"

end Web.Wasm.Http
