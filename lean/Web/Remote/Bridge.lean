import Remote.Model

namespace Web.Remote

def remoteMethod (operation : Operation) : String := operation.request.method
def remoteTarget (operation : Operation) : String := operation.request.target
def remoteContentType (operation : Operation) : String := operation.request.contentType
def remoteBody (operation : Operation) : ByteArray := operation.request.body
def remoteKey (operation : Operation) : Array String := operation.request.idempotencyKey.toArray
def remoteAuthentication (operation : Operation) : Array String :=
  match operation.authentication with | .anonymous => #[] | .required permission => #[permission]
def remoteTimeout (operation : Operation) : Nat := operation.timeoutMs
def remoteCancellation (operation : Operation) : String :=
  match operation.cancellation with | .abort => "abort"
def remoteRetry (operation : Operation) : String :=
  match operation.retry with | .never => "never" | .read _ => "read" | .keyed _ => "keyed"
def remoteAttempts (operation : Operation) : Nat := operation.retry.attempts
def remoteResponseLimit (operation : Operation) : Nat := operation.responseByteLimit
def remoteTargetLimit (operation : Operation) : Nat := operation.targetByteLimit
def remoteResponseMake (status : Nat) (contentType : String) (body : ByteArray) : WireResponse :=
  ⟨status, contentType, body⟩
def remoteNetwork (message : String) : TransportFailure := .network message
def remoteTimeoutFailure : TransportFailure := .timeout
def remoteCancelled : TransportFailure := .cancelled
def remoteResponseLimitFailure (limit : Nat) : TransportFailure := .responseLimit limit
def remotePolicyFailure (message : String) : TransportFailure := .policy message

end Web.Remote
