import Workspace.Model

namespace Web.Examples.Workspace.Server

def initialWorkspace (_ : Unit) : String := (encodeWorkspace seed).toOption.getD ""

def validateWorkspace (text : String) : String :=
  match decodeWorkspace text with | .ok _ => "" | .error error => error

def applyRequest (current request : String) : String :=
  let result := do
    let workspace ← decodeWorkspace current
    let changed ← applyCommand workspace request
    encodeWorkspace changed
  let value : Codec.Value := match result with
    | .ok text => .object [("ok", .bool true), ("value", .string text), ("error", .string "")]
    | .error error => .object [("ok", .bool false), ("value", .string ""), ("error", .string error)]
  (Codec.serialize value { maxBytes := workspaceLimits.maxBytes * 4, maxStringBytes := workspaceLimits.maxBytes }).toOption.getD
    "{\"ok\":false,\"value\":\"\",\"error\":\"Unable to encode the response\"}"

end Web.Examples.Workspace.Server
