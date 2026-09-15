import Codec.Model
import Core.Task

namespace Web.Remote

inductive Method where
  | get | post | put | patch | delete
  deriving BEq, DecidableEq, Repr

def Method.text : Method → String
  | .get => "GET" | .post => "POST" | .put => "PUT" | .patch => "PATCH" | .delete => "DELETE"

inductive Authentication where
  | anonymous
  | required (permission : String)
  deriving BEq, DecidableEq, Repr

inductive Authorization where
  | allow | unauthenticated | forbidden
  deriving BEq, DecidableEq, Repr

inductive Cancellation where
  | abort
  deriving BEq, DecidableEq, Repr

inductive Retry where
  | never
  | read (attempts : Nat)
  | keyed (attempts : Nat)
  deriving BEq, DecidableEq, Repr

def Retry.attempts : Retry → Nat
  | .never => 1 | .read count | .keyed count => count

structure Endpoint (Request Response ApplicationError : Type) where
  path : String
  method : Method
  request : Codec.Schema Request
  response : Codec.Schema Response
  error : Codec.Schema ApplicationError
  errorStatuses : List Nat := [400, 409, 422]
  authentication : Authentication := .anonymous
  timeoutMs : Nat := 30000
  cancellation : Cancellation := .abort
  retry : Retry := .never
  requestLimits : Codec.Limits := {}
  responseLimits : Codec.Limits := {}
  targetByteLimit : Nat := 8192

structure WireRequest where
  method : String
  target : String
  contentType : String
  body : ByteArray
  idempotencyKey : Option String := none

structure WireResponse where
  status : Nat
  contentType : String
  body : ByteArray

inductive TransportFailure where
  | network (message : String)
  | timeout
  | cancelled
  | responseLimit (limit : Nat)
  | limit (message : String)
  | policy (message : String)
  deriving BEq, DecidableEq, Repr

inductive Phase where
  | request | response | application
  deriving BEq, DecidableEq, Repr

inductive Failure (ApplicationError : Type) where
  | configuration (message : String)
  | transport (failure : TransportFailure)
  | encode (error : Codec.Error)
  | status (status : Nat)
  | mediaType (status : Nat)
  | decode (phase : Phase) (error : Codec.Error)
  | version (phase : Phase)
  | application (status : Nat) (error : ApplicationError)
  deriving BEq, DecidableEq, Repr

inductive RequestFailure where
  | configuration (message : String)
  | authorization (decision : Authorization)
  | method
  | target
  | mediaType
  | idempotencyKey
  | decode (error : Codec.Error)
  deriving BEq, DecidableEq, Repr

structure Operation where
  request : WireRequest
  authentication : Authentication
  timeoutMs : Nat
  cancellation : Cancellation
  retry : Retry
  responseByteLimit : Nat
  targetByteLimit : Nat

def effects : EffectSig where
  Operation := Operation
  Result _ := WireResponse
  Error _ := TransportFailure

end Web.Remote
