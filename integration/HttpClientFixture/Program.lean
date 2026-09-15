import Http.Client

namespace Web.Integration.HttpClientFixture

def failureName : Remote.TransportFailure → String
  | .network _ => "network"
  | .timeout => "timeout"
  | .cancelled => "cancelled"
  | .responseLimit _ | .limit _ => "response-limit"
  | .policy _ => "policy"

def summarize (result : Except Remote.TransportFailure Http.Response) : Array String :=
  match result with
  | .error error => #["error", failureName error]
  | .ok response =>
    #["ok", toString response.status, response.headers.get? "X-Reply" |>.getD "",
      response.headers.get? "Content-Type" |>.getD ""] ++
      response.body.data.map (fun byte => toString byte.toNat)

def task (method target : String) (body : ByteArray) (limit timeout : Nat) :
    Task Http.effects (Array String) := do
  let client : Http.Client := { responseByteLimit := limit, timeoutMs := timeout, credentials := .omit, originPolicy := .any }
  let headers := if method == "GET" || method == "HEAD" then
      #[("X-Fixture", "lean")]
    else #[("X-Fixture", "lean"), ("Content-Type", "application/octet-stream")]
  return summarize (← client.send { method, url := target, headers, body })

def stdTask (target tag : String) (body : ByteArray) : Task Http.effects (Array String) := do
  let request := Std.Http.Request.new
    |>.method .post
    |>.uri! target
    |>.header! "X-Fixture" tag
    |>.header! "Content-Type" "application/octet-stream"
    |>.body body
  return summarize (← ({ credentials := .omit, originPolicy := .any } : Http.Client).sendStd request)

end Web.Integration.HttpClientFixture
