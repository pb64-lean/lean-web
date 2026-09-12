import Init.Data.List.Lemmas

namespace Web.Worker

def protocolVersion : Nat := 1

structure Correlation where
  session : String
  ownerSession : String
  ownerGeneration : Nat
  operation : String
  revision : Nat
  request : Nat
  deriving DecidableEq, Repr

structure Header where
  version : Nat
  correlation : Correlation
  deriving DecidableEq, Repr

def Header.accepts (expected : Correlation) (received : Header) : Bool :=
  decide (received.version = protocolVersion ∧ received.correlation = expected)

structure Session where
  identity : String
  pending : List Correlation := []

def Session.accepts (session : Session) (header : Header) : Bool :=
  decide (header.version = protocolVersion ∧ header.correlation.session = session.identity ∧
    header.correlation ∈ session.pending)

def Session.cancel (session : Session) (job : Correlation) : Session :=
  { session with pending := session.pending.filter (· != job) }

def Session.restart (_session : Session) (identity : String) : Session := ⟨identity, []⟩

end Web.Worker
