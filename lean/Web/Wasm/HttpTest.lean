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
  let source := operation "GET" .never
  ensure (match Http.outcome source (.failure 1 ⟨.timeout, "deadline"⟩) with
    | .ok (.error .timeout) => true | _ => false) "HTTP timeout outcome changed"
  ensure (match Http.outcome source (.failure 1 ⟨.network, "offline"⟩) with
    | .ok (.error (.network "offline")) => true | _ => false) "HTTP network outcome changed"
  ensure (match Http.outcome source (.failure 1 ⟨.cancelled, "cancelled"⟩) with
    | .ok (.error .cancelled) => true | _ => false) "HTTP cancellation outcome changed"

end Web.Wasm.HttpTest

def main : IO Unit := Web.Wasm.HttpTest.run
