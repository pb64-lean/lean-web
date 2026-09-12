import Worker.Types

namespace Web.Worker

def validName (name : String) : Bool :=
  !name.isEmpty && name.utf8ByteSize ≤ 128 && name.toList.all (fun char =>
    char.isAlphanum && char.toNat < 128 || ['.', '-', '_'].contains char)

def Procedure.validate (procedure : Procedure Input Output ApplicationError) : Except String Unit := do
  unless validName procedure.name do throw "invalid procedure name"
  unless !procedure.request.name.isEmpty && !procedure.response.name.isEmpty && !procedure.error.name.isEmpty do
    throw "schema names must be nonempty"
  unless 0 < procedure.timeoutMs && procedure.timeoutMs ≤ 2147483647 do throw "invalid timeout"
  unless 0 < procedure.requestLimits.maxBytes && procedure.requestLimits.maxBytes ≤ 16777216 &&
      0 < procedure.responseLimits.maxBytes && procedure.responseLimits.maxBytes ≤ 16777216 do throw "invalid byte limit"

def Procedure.prepare (procedure : Procedure Input Output ApplicationError) (input : Input) :
    Except (Failure ApplicationError) Operation := do
  procedure.validate.mapError Failure.configuration
  let text ← (procedure.request.encode input procedure.requestLimits).mapError Failure.encode
  return ⟨procedure.name, text.toUTF8, procedure.timeoutMs, procedure.responseLimits.maxBytes, procedure.transfer⟩

def Procedure.decode (procedure : Procedure Input Output ApplicationError) (outcome : Outcome) :
    Except (Failure ApplicationError) Output := do
  if outcome.success then
    (Codec.decodeUtf8 procedure.response.envelope outcome.body procedure.responseLimits).mapError Failure.decode
  else
    let error ← (Codec.decodeUtf8 procedure.error.envelope outcome.body procedure.responseLimits).mapError Failure.decode
    throw (.application error)

def call (procedure : Procedure Input Output ApplicationError) (input : Input) :
    Task effects (Except (Failure ApplicationError) Output) :=
  match procedure.prepare input with
  | .error error => .pure (.error error)
  | .ok operation => do
    match ← Task.perform (effects := effects) operation with
    | .error error => return .error (.transport error)
    | .ok outcome => return procedure.decode outcome

def Procedure.serve (procedure : Procedure Input Output ApplicationError)
    (handler : Input → Except ApplicationError Output) : Service := {
  name := procedure.name
  requestBytes := procedure.requestLimits.maxBytes
  responseBytes := procedure.responseLimits.maxBytes
  run := fun bytes => do
    procedure.validate.mapError TransportFailure.protocol
    let input ← (Codec.decodeUtf8 procedure.request.envelope bytes procedure.requestLimits).mapError TransportFailure.codec
    match handler input with
    | .ok value =>
      let text ← (procedure.response.encode value procedure.responseLimits).mapError TransportFailure.codec
      return ⟨true, text.toUTF8⟩
    | .error error =>
      let text ← (procedure.error.encode error procedure.responseLimits).mapError TransportFailure.codec
      return ⟨false, text.toUTF8⟩ }

def dispatch (services : List Service) (name : String) (bytes : ByteArray) : Except TransportFailure Outcome := do
  match services.filter (·.name == name) with
  | [service] => service.run bytes
  | [] => throw (.protocol "unknown procedure")
  | _ => throw (.protocol "duplicate procedure")

end Web.Worker
