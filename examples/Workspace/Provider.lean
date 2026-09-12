import Workspace.Types
import Remote.Provider
import Remote.Model

namespace Web.Examples.Workspace

def remoteOperation : Operation → Remote.Operation
  | .load => {
      request := ⟨"GET", "/api/workspace", "", .empty, none⟩
      authentication := .anonymous, timeoutMs := 15000, cancellation := .abort, retry := .never
      responseByteLimit := workspaceLimits.maxBytes, targetByteLimit := 8192 }
  | .save body => {
      request := ⟨"POST", "/api/workspace", "application/json; charset=utf-8", body.toUTF8, none⟩
      authentication := .anonymous, timeoutMs := 15000, cancellation := .abort, retry := .never
      responseByteLimit := workspaceLimits.maxBytes, targetByteLimit := 8192 }

def responseWorkspace (response : Remote.WireResponse) : Except String Workspace := do
  unless Remote.isJson response.contentType do throw "The workspace server returned an unexpected response."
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
  | .responseLimit _ => "The workspace response exceeds its size limit."
  | .policy _ => "The workspace request could not be sent."
  | .cancelled => "The workspace request was cancelled."
  | .network _ => "Unable to reach the workspace. Check your connection and try again."

def provider : Compiler.Capability.Provider effects .browser where
  encode operation := Remote.provider.encode (remoteOperation operation)
  success operation value := do
    let response ← Remote.provider.success (remoteOperation operation) value
    return responseWorkspace response
  failure operation value := do
    let failure ← Remote.provider.failure (remoteOperation operation) value
    return transportMessage failure

end Web.Examples.Workspace
