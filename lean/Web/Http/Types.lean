import HttpLean.Types
import Remote.Types

namespace Web.Http

structure Client where
  timeoutMs : Nat := 30000
  responseByteLimit : Nat := 8 * 1024 * 1024
  requestByteLimit : Nat := 8 * 1024 * 1024
  headerByteLimit : Nat := 65536
  targetByteLimit : Nat := 8192
  authentication : Remote.Authentication := .anonymous
  cancellation : Remote.Cancellation := .abort
  retry : Remote.Retry := .never

structure Operation where
  request : HttpLean.Request
  client : Client := {}

def effects : EffectSig where
  Operation := Operation
  Result _ := HttpLean.Response
  Error _ := Remote.TransportFailure

end Web.Http
