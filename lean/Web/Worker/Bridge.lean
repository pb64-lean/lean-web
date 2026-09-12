import Worker.Model
import Worker.Protocol

namespace Web.Worker

def workerName (operation : Operation) := operation.name
def workerBody (operation : Operation) := operation.body
def workerTimeout (operation : Operation) := operation.timeoutMs
def workerResponseLimit (operation : Operation) := operation.responseBytes
def workerTransfer (operation : Operation) : String := if operation.transfer == .move then "move" else "copy"
def workerOutcome (success : Bool) (body : ByteArray) : Outcome := ⟨success, body⟩
def workerFailure (kind message : String) : TransportFailure :=
  match kind with
  | "startup" => .startup message | "crashed" => .crashed message | "overflow" => .overflow
  | "timeout" => .timeout | "cancelled" => .cancelled | "disposed" => .disposed
  | "clone" => .clone message | "codec" => .codec { kind := .invalidValue message }
  | _ => .protocol message
def workerFailureKind : TransportFailure → String
  | .startup _ => "startup" | .crashed _ => "crashed" | .protocol _ => "protocol"
  | .clone _ => "clone" | .codec _ => "codec" | .overflow => "overflow"
  | .timeout => "timeout" | .cancelled => "cancelled" | .disposed => "disposed"
def workerServiceName (service : Service) := service.name
def workerServiceRequestLimit (service : Service) := service.requestBytes
def workerServiceResponseLimit (service : Service) := service.responseBytes
def workerServiceRun (service : Service) (bytes : ByteArray) := service.run bytes
def workerResultKind : Except TransportFailure Outcome → String
  | .ok result => if result.success then "success" else "application"
  | .error error => workerFailureKind error
def workerResultBody : Except TransportFailure Outcome → ByteArray
  | .ok result => result.body | .error _ => ByteArray.empty

end Web.Worker
