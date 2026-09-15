import Workspace.Types
import Http.Client
import Remote.Model

namespace Web.Examples.Workspace

def client : Web.Http.Client := {
  timeoutMs := 15000
  responseByteLimit := workspaceLimits.maxBytes
  requestByteLimit := workspaceLimits.maxBytes }

def loadRequest : HttpLean.Request := { url := "/api/workspace" }

def saveRequest (body : String) : HttpLean.Request := {
  method := "POST", url := "/api/workspace"
  headers := #[("Content-Type", "application/json; charset=utf-8")]
  body := body.toUTF8 }

def responseWorkspace (response : Http.Response) : Except String Workspace := do
  if response.responseType.filtered then throw "The workspace response is inaccessible."
  unless Remote.isJson ((response.headers.get? "content-type").getD "") do throw "The workspace server returned an unexpected response."
  let some text := String.fromUTF8? response.body | throw "The workspace response must be UTF-8."
  if Remote.isSuccess response.status then decodeWorkspace text else
    match Codec.parse text workspaceLimits with
    | .ok (.object fields) =>
      match fields.find? (·.1 == "error") with
      | some (_, .string error) => throw error
      | _ => throw "The workspace could not be saved. Try again."
    | _ => throw "The workspace could not be saved. Try again."

def transportMessage : Remote.TransportFailure → String
  | .timeout => "The request timed out. Refresh and try again."
  | .responseLimit _ | .limit _ => "The workspace response exceeds its size limit."
  | .policy _ => "The workspace request could not be sent."
  | .cancelled => "The workspace request was cancelled."
  | .network _ => "Unable to reach the workspace. Check your connection and try again."

def requestWorkspace (request : HttpLean.Request) : Task effects (Except String Workspace) := do
  match ← client.send request with
  | .ok response => return responseWorkspace response
  | .error failure => return .error (transportMessage failure)

def loadWorkspace : Task effects (Except String Workspace) := requestWorkspace loadRequest

def saveWorkspace (body : String) : Task effects (Except String Workspace) :=
  requestWorkspace (saveRequest body)

end Web.Examples.Workspace
