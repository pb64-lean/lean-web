import Wasm.Http

namespace Web.Wasm.HttpTest

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def operation (method : String) (retry : Remote.Retry)
    (headers : HttpLean.Headers := #[]) : Web.Http.Operation := {
  request := { method, url := "/api/items", headers }
  client := { timeoutMs := 725, retry }
}

private def checkPolicy (source : Web.Http.Operation)
    (expected : LeanWasm.Browser.FetchRetryMode) (attempts : UInt32) : IO Unit := do
  let .ok (.fetch request) := Http.hostCall source
    | throw (IO.userError "HTTP operation did not become a Fetch call")
  let some policy := request.policy
    | throw (IO.userError "HTTP Fetch policy was omitted")
  ensure (policy.timeoutMs == 725) "HTTP Fetch timeout changed"
  ensure (policy.cancellation == .abort) "HTTP Fetch cancellation changed"
  ensure (policy.retry == expected && policy.attempts == attempts) "HTTP Fetch retry changed"

def run : IO Unit := do
  checkPolicy (operation "GET" .never) .never 1
  checkPolicy (operation "GET" (.read 3)) .read 3
  checkPolicy (operation "POST" (.keyed 4) #[("Idempotency-Key", "item-42")]) .keyed 4
  let configured : Web.Http.Operation := {
    request := { method := "POST", url := "https://api.example/items", body := "hello".toUTF8 }
    client := {
      authentication := .required "items.write"
      credentials := .include
      redirect := .manual
      originPolicy := .allowed #["https://api.example"]
      requestByteLimit := 11
      responseByteLimit := 13
      headerByteLimit := 17
    }
  }
  let .ok (.fetch configuredRequest) := Http.hostCall configured
    | throw (IO.userError "Configured HTTP request failed")
  ensure (configuredRequest.authentication == .required "items.write" &&
    configuredRequest.credentials == .include && configuredRequest.redirect == .manual &&
    configuredRequest.originPolicy == .allowed #["https://api.example"] &&
    configuredRequest.limits == ⟨11, 13, 17⟩) "HTTP client policies were lost"
  ensure (match configuredRequest.request.body with
    | .buffered bytes => bytes == "hello".toUTF8 | _ => false) "HTTP body changed"
  let source := operation "GET" .never
  let .ok (.fetchOpen downloaded) := Http.streamingHostCall (.open source)
    | throw (IO.userError "GET response streaming failed")
  ensure (match downloaded.request.body with | .buffered bytes => bytes.isEmpty | _ => false)
    "GET response streaming must retain a buffered body"
  let .ok (.fetchOpen uploaded) := Http.streamingHostCall
      (.openStreaming { configured with request := { configured.request with body := ByteArray.empty } } (some 6))
    | throw (IO.userError "Streaming upload failed")
  ensure (match uploaded.request.body with | .stream (some 6) => true | _ => false)
    "Streaming request length changed"
  let transaction : Web.Http.Transaction := ⟨7, 4⟩
  ensure (match Http.streamingOutcome (.read transaction 3) (.success 1 (.bytes "abc".toUTF8)) with
    | .ok (.ok (some bytes)) => bytes == "abc".toUTF8 | _ => false) "HTTP stream chunk changed"
  ensure (match Http.streamingOutcome (.read transaction 3) (.success 1 .unit) with
    | .ok (.ok none) => true | _ => false) "HTTP stream EOF changed"
  ensure (match Http.outcome source (.success 1 (.fetchResponse {
      url := "", status := .filtered, responseType := .opaqueRedirect, body := ByteArray.empty })) with
    | .ok (.ok value) => value.status == 0 && value.responseType == .opaqueRedirect && value.toHttpLean?.isNone
    | _ => false) "Filtered Fetch status was fabricated"
  ensure (match Http.outcome source (.success 1 (.fetchResponse {
      url := "/resource", status := .http .ok, statusText := "", responseType := .basic,
      body := ByteArray.empty })) with
    | .ok (.ok value) => value.status == 200 && value.statusText == "" | _ => false)
    "Fetch status text was replaced with a standard reason phrase"
  ensure (match Http.outcome source (.failure 1 ⟨.timeout, "deadline"⟩) with
    | .ok (.error .timeout) => true | _ => false) "HTTP timeout outcome changed"
  ensure (match Http.outcome source (.failure 1 ⟨.network, "offline"⟩) with
    | .ok (.error (.network "offline")) => true | _ => false) "HTTP network outcome changed"
  ensure (match Http.outcome source (.failure 1 ⟨.cancelled, "cancelled"⟩) with
    | .ok (.error .cancelled) => true | _ => false) "HTTP cancellation outcome changed"

end Web.Wasm.HttpTest

def main : IO Unit := Web.Wasm.HttpTest.run
