import Codec.Model
import Core.Task

namespace Web.Worker

inductive Transfer where
  | copy | move
  deriving BEq, DecidableEq, Repr

structure Procedure (Input Output ApplicationError : Type) where
  name : String
  request : Codec.Schema Input
  response : Codec.Schema Output
  error : Codec.Schema ApplicationError
  timeoutMs : Nat := 30000
  requestLimits : Codec.Limits := {}
  responseLimits : Codec.Limits := {}
  transfer : Transfer := .copy

inductive TransportFailure where
  | startup (message : String)
  | crashed (message : String)
  | protocol (message : String)
  | clone (message : String)
  | codec (error : Codec.Error)
  | overflow
  | timeout
  | cancelled
  | disposed
  deriving BEq, DecidableEq, Repr

inductive Failure (ApplicationError : Type) where
  | configuration (message : String)
  | encode (error : Codec.Error)
  | decode (error : Codec.Error)
  | transport (error : TransportFailure)
  | application (error : ApplicationError)
  deriving BEq, DecidableEq, Repr

structure Operation where
  name : String
  body : ByteArray
  timeoutMs : Nat
  responseBytes : Nat
  transfer : Transfer

structure Outcome where
  success : Bool
  body : ByteArray

def effects : EffectSig where
  Operation := Operation
  Result _ := Outcome
  Error _ := TransportFailure

structure Service where
  name : String
  requestBytes : Nat
  responseBytes : Nat
  run : ByteArray → Except TransportFailure Outcome

end Web.Worker
