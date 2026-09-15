import Wasm.Effect

namespace Web.Wasm.Browser

open LeanWasm.Browser

def effects : EffectSig where
  Operation := HostCall
  Result
    | .consoleWrite .. => Unit
    | .monotonicNanos => UInt64
    | .sleep _ => Unit
    | .fetch _ => FetchResponse
    | .storageGet .. => Option String
    | .storageSet .. | .storageRemove .. => Unit
    | .randomBytes _ | .workerCall .. | .readFile _ => ByteArray
    | .writeFile .. | .removeFile _ => Unit
    | .domQuery _ => Option Handle
    | .domCreate _ => Handle
    | .domCall .. => Unit
    | .extension .. => String
  Error _ := HostError

private def success : (operation : HostCall) → HostValue →
    Except String (effects.Result operation)
  | .consoleWrite .., .unit => pure ()
  | .monotonicNanos, .timestamp value => pure value
  | .sleep _, .unit => pure ()
  | .fetch _, .fetchResponse value => pure value
  | .storageGet .., .unit => pure none
  | .storageGet .., .text value => pure (some value)
  | .storageSet .., .unit => pure ()
  | .storageRemove .., .unit => pure ()
  | .randomBytes _, .bytes value => pure value
  | .workerCall .., .bytes value => pure value
  | .readFile _, .bytes value => pure value
  | .writeFile .., .unit => pure ()
  | .removeFile _, .unit => pure ()
  | .domQuery _, .unit => pure none
  | .domQuery _, .handle value => pure (some value)
  | .domCreate _, .handle value => pure value
  | .domCall .., .unit => pure ()
  | .extension .., .text value => pure value
  | _, _ => throw "Browser effect received an incompatible host value"

private def complete (operation : HostCall) : HostCompletion →
    Except String (effects.Outcome operation)
  | .success _ value => return .ok (← success operation value)
  | .failure _ error => return .error error

def interpreter : EffectInterpreter effects where
  task operation := return { call := operation, complete := complete operation }
  subscription _ := throw "Browser host calls do not define event subscriptions"

def perform (operation : effects.Operation) : Task effects (effects.Outcome operation) :=
  Task.perform operation

def consoleWrite (level : ConsoleLevel) (message : String) : Task effects (Except HostError Unit) :=
  perform (.consoleWrite level message)

def monotonicNanos : Task effects (Except HostError UInt64) := perform .monotonicNanos

def sleep (milliseconds : UInt64) : Task effects (Except HostError Unit) :=
  perform (.sleep milliseconds)

def fetch (request : FetchRequest) : Task effects (Except HostError FetchResponse) :=
  perform (.fetch request)

def storageGet (area : StorageArea) (key : String) :
    Task effects (Except HostError (Option String)) :=
  perform (.storageGet area key)

def storageSet (area : StorageArea) (key value : String) : Task effects (Except HostError Unit) :=
  perform (.storageSet area key value)

def storageRemove (area : StorageArea) (key : String) : Task effects (Except HostError Unit) :=
  perform (.storageRemove area key)

def randomBytes (count : Nat) : Task effects (Except HostError ByteArray) :=
  perform (.randomBytes count)

def workerCall (worker : Handle) (payload : ByteArray) : Task effects (Except HostError ByteArray) :=
  perform (.workerCall worker payload)

def readFile (path : String) : Task effects (Except HostError ByteArray) :=
  perform (.readFile path)

def writeFile (path : String) (contents : ByteArray) : Task effects (Except HostError Unit) :=
  perform (.writeFile path contents)

def removeFile (path : String) : Task effects (Except HostError Unit) :=
  perform (.removeFile path)

def domQuery (selector : String) : Task effects (Except HostError (Option Handle)) :=
  perform (.domQuery selector)

def domCreate (tagName : String) : Task effects (Except HostError Handle) :=
  perform (.domCreate tagName)

def domCall (target : Handle) (operation : DomOperation) : Task effects (Except HostError Unit) :=
  perform (.domCall target operation)

def domRelease (target : Handle) : Task effects (Except HostError Unit) :=
  domCall target .release

structure Extension (Input Output : Type) where
  name : String
  input : LeanWasm.Application.Codec Input
  output : LeanWasm.Application.Codec Output

def Extension.call (extension : Extension Input Output) (input : Input) :
    Task effects (Except HostError Output) := do
  match ← perform (.extension extension.name (extension.input.encode input)) with
  | .error error => pure (.error error)
  | .ok value => pure <| match extension.output.decode value with
    | .ok result => .ok result
    | .error message => .error { code := .malformed, message }

end Web.Wasm.Browser
