import HttpLean.Types
import Remote.Types

namespace Web.Http

inductive Credentials where
  | omit
  | sameOrigin
  | include
  deriving BEq, DecidableEq, Repr

inductive Redirect where
  | follow
  | error
  | manual
  deriving BEq, DecidableEq, Repr

inductive OriginPolicy where
  | sameOrigin
  | allowed (origins : Array String)
  | any
  deriving BEq, Repr

inductive ResponseType where
  | basic
  | cors
  | default
  | error
  | opaque
  | opaqueRedirect
  deriving BEq, DecidableEq, Repr

def ResponseType.filtered : ResponseType → Bool
  | .error | .opaque | .opaqueRedirect => true
  | .basic | .cors | .default => false

structure ResponseHead where
  url : String := ""
  status : Nat
  statusText : String := ""
  responseType : ResponseType := .default
  headers : HttpLean.Headers := #[]
  deriving BEq, Repr

structure Response extends ResponseHead where
  body : ByteArray

def Response.toHttpLean? (response : Response) : Option HttpLean.Response :=
  if response.responseType.filtered then none else some {
    status := response.status
    headers := response.headers
    body := response.body
  }

structure Client where
  timeoutMs : Nat := 30000
  responseByteLimit : Nat := 8 * 1024 * 1024
  requestByteLimit : Nat := 8 * 1024 * 1024
  headerByteLimit : Nat := 65536
  targetByteLimit : Nat := 8192
  authentication : Remote.Authentication := .anonymous
  credentials : Credentials := .sameOrigin
  redirect : Redirect := .error
  originPolicy : OriginPolicy := .sameOrigin
  cancellation : Remote.Cancellation := .abort
  retry : Remote.Retry := .never

structure Operation where
  request : HttpLean.Request
  client : Client := {}

def effects : EffectSig where
  Operation := Operation
  Result _ := Response
  Error _ := Remote.TransportFailure

structure Transaction where
  slot : UInt32
  generation : UInt32
  deriving BEq, DecidableEq, Repr

inductive StreamingOperation where
  | open (operation : Operation)
  | openStreaming (operation : Operation) (expectedBytes : Option Nat)
  | write (transaction : Transaction) (chunk : ByteArray)
  | finish (transaction : Transaction)
  | read (transaction : Transaction) (maximumBytes : Nat)
  | close (transaction : Transaction)

def streamingEffects : EffectSig where
  Operation := StreamingOperation
  Result
    | .open .. | .openStreaming .. => Transaction
    | .write .. => Unit
    | .finish .. => ResponseHead
    | .read .. => Option ByteArray
    | .close .. => Unit
  Error _ := Remote.TransportFailure

end Web.Http
