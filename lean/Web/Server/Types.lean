import Remote.Types
import Route.Encoding

namespace Web.Server

structure Limits where
  requestBytes : Nat := 1048576
  responseBytes : Nat := 8388608
  target : Route.Limits := {}
  headers : Nat := 64
  headerBytes : Nat := 32768
  timeoutMs : Nat := 30000
  deriving BEq, DecidableEq, Repr

abbrev Headers := List (String × String)

structure RawRequest where
  method : String
  target : String
  headers : Headers := []
  body : ByteArray := .empty

structure Request where
  method : String
  target : Route.Target
  headers : Headers
  body : ByteArray
  rawTarget : String := ""

structure Response where
  status : Nat := 200
  headers : Headers := []
  body : ByteArray := .empty

def defaultChallenge := "Bearer"

inductive Failure where
  | configuration
  | method (allowed : List String := [])
  | target
  | headers
  | mediaType
  | payload
  | idempotencyKey
  | version
  | requestLimit
  | responseLimit
  | response
  | unauthenticated (challenge : String := defaultChallenge)
  | forbidden
  | csrf
  | timeout
  | cancelled
  | internal
  deriving BEq, DecidableEq, Repr

structure Session where
  subject : String
  permissions : List String
  csrfToken : Option String := none

inductive Credential where
  | none | header | cookie
  deriving BEq, DecidableEq, Repr

structure Authority where
  session : Option Session := none
  credential : Credential := .none
  challenge : String := defaultChallenge

structure Security where
  origin : String
  requireCookieOrigin : Bool := true

inductive SameSite where
  | strict | lax | none
  deriving BEq, DecidableEq, Repr

structure SessionCookie where
  name : String := "__Host-web-session"
  value : String
  sameSite : SameSite := .lax
  maxAgeSeconds : Option Nat := none

end Web.Server
