import Wasm.Effect
import Route.Protocol

namespace Web.Wasm.Route

def extensionName : String := "web.navigation"

private def complete (operation : Web.Route.NavigationOperation) : LeanWasm.Browser.HostCompletion →
    Except String (Web.Route.navigationEffects.Outcome operation)
  | .failure _ error => pure (.error error.message)
  | .success _ (.text value) => return .ok (← Web.Route.Protocol.success operation value)
  | .success _ _ => throw "Navigation received an incompatible host value"

def interpreter : EffectInterpreter Web.Route.navigationEffects where
  task operation := do
    unless (match operation with | .changes => false | _ => true) do
      throw "Location changes require a subscription"
    return {
      call := .extension extensionName (← Web.Route.Protocol.encode operation)
      complete := complete operation
    }
  subscription operation := do
    match operation with
    | .changes => return {
        source := .extension extensionName (← Web.Route.Protocol.encode operation)
        decode := fun
          | .error error => pure (.error error.message)
          | .ok payload => do
              let text ← LeanWasm.Application.Codec.rawJson.decodePayload payload.source payload.attachments
              return .ok (← Web.Route.Protocol.success .changes text)
      }
    | _ => throw "Only location changes can be subscribed"

end Web.Wasm.Route
