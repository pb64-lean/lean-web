import Http.Http
import Wasm.Effect

namespace Web.Wasm.Http

private def method (value : String) : Except String Std.Http.Method :=
  match Std.Http.Method.ofString? value with
  | some method => .ok method
  | none => .error s!"Unsupported HTTP method {value}"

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

def hostCall (operation : Web.Http.Operation) : Except String LeanWasm.Browser.HostCall := do
  let _ ← operation.client.prepare operation.request
  let request : Std.Http.Request ByteArray := {
    line := {
      method := ← method operation.request.method
      version := .v11
      headers := ← headers operation.request.headers
    }
    body := operation.request.body
  }
  return .fetch {
    url := operation.request.url
    request
    policy := some {
      timeoutMs := operation.client.timeoutMs.toUInt64
      cancellation := .abort
      retry := retry operation.client.retry
      attempts := operation.client.retry.attempts.toUInt32
    }
  }

private def transportFailure (error : LeanWasm.Browser.HostError) : Remote.TransportFailure :=
  match error.code with
  | .cancelled | .disposed => .cancelled
  | .timeout => .timeout
  | .network => .network error.message
  | .malformed => .policy error.message
  | .unavailable | .invalidHandle | .hostException => .network error.message

def outcome (operation : Web.Http.Operation) : LeanWasm.Browser.HostCompletion →
    Except String (Web.Http.effects.Outcome operation)
  | .failure _ error => .ok (.error (transportFailure error))
  | .success _ (.fetchResponse response) =>
      if response.body.size > operation.client.responseByteLimit then
        .ok (.error (.responseLimit operation.client.responseByteLimit))
      else
        .ok (.ok {
          status := response.status.toCode.toNat
          headers := response.headers.toArray.map fun (name, value) => (toString name, toString value)
          body := response.body
        })
  | .success _ _ => .error "HTTP effect received a non-fetch completion"

def interpreter : EffectInterpreter Web.Http.effects where
  task operation := return {
    call := ← hostCall operation
    complete := outcome operation
  }
  subscription _ := throw "HTTP effects do not define subscriptions"

end Web.Wasm.Http
