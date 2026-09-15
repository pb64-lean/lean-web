import Wasm.Effect
import LeanWasm.Computation
import LeanWasm.Extension

namespace Web.Wasm.Browser

open LeanWasm.Browser

def effects : EffectSig where
  Operation := HostCall
  Result
    | .consoleWrite .. => Unit
    | .monotonicNanos => UInt64
    | .sleep _ => Unit
    | .fetch _ => FetchResponse
    | .fetchOpen _ => Handle
    | .fetchWrite .. | .fetchClose .. => Unit
    | .fetchFinish _ => FetchResponseHead
    | .fetchRead .. => Option ByteArray
    | .webSocketSend .. | .webSocketClose .. => Unit
    | .storageGet .. => Option String
    | .storageSet .. | .storageRemove .. => Unit
    | .randomBytes _ | .workerCall .. | .compute .. | .readFile _ => ByteArray
    | .writeFile .. | .removeFile _ => Unit
    | .fileRead .. => ByteArray
    | .fileRelease _ => Unit
    | .domQuery _ => Option Handle
    | .domCreate _ => Handle
    | .domCall _ (.read _) | .domCall _ (.invoke ..) | .domCall _ .getSelection => String
    | .domCall .. => Unit
    | .extension _ (.text _) => String
    | .extension _ (.bytes _) => ByteArray
  Error _ := HostError

private def success : (operation : HostCall) → HostValue →
    Except String (effects.Result operation)
  | .consoleWrite .., .unit => pure ()
  | .monotonicNanos, .timestamp value => pure value
  | .sleep _, .unit => pure ()
  | .fetch _, .fetchResponse value => pure value
  | .fetchOpen _, .handle value => pure value
  | .fetchWrite .., .unit => pure ()
  | .fetchClose .., .unit => pure ()
  | .fetchFinish _, .fetchResponseHead value => pure value
  | .fetchRead .., .bytes value => pure (some value)
  | .fetchRead .., .unit => pure none
  | .webSocketSend .., .unit | .webSocketClose .., .unit => pure ()
  | .storageGet .., .unit => pure none
  | .storageGet .., .text value => pure (some value)
  | .storageSet .., .unit => pure ()
  | .storageRemove .., .unit => pure ()
  | .randomBytes _, .bytes value => pure value
  | .workerCall .., .bytes value => pure value
  | .compute .., .bytes value => pure value
  | .readFile _, .bytes value => pure value
  | .writeFile .., .unit => pure ()
  | .removeFile _, .unit => pure ()
  | .fileRead .., .bytes value => pure value
  | .fileRelease _, .unit => pure ()
  | .domQuery _, .unit => pure none
  | .domQuery _, .handle value => pure (some value)
  | .domCreate _, .handle value => pure value
  | .domCall _ (.read _), .text value => pure value
  | .domCall _ (.invoke ..), .text value => pure value
  | .domCall _ .getSelection, .text value => pure value
  | .domCall _ (.write ..), .unit | .domCall _ (.setSelection _), .unit => pure ()
  | .domCall _ (.setText _), .unit | .domCall _ (.setAttribute ..), .unit |
      .domCall _ (.appendChild _), .unit | .domCall _ .remove, .unit | .domCall _ .release, .unit => pure ()
  | .extension _ (.text _), .text value => pure value
  | .extension _ (.bytes _), .bytes value => pure value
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

def fetchOpen (request : FetchRequest) : Task effects (Except HostError Handle) :=
  perform (.fetchOpen request)

def fetchWrite (transaction : Handle) (chunk : ByteArray) : Task effects (Except HostError Unit) :=
  perform (.fetchWrite transaction chunk)

def fetchFinish (transaction : Handle) : Task effects (Except HostError FetchResponseHead) :=
  perform (.fetchFinish transaction)

def fetchRead (transaction : Handle) (maximumBytes : UInt64) :
    Task effects (Except HostError (Option ByteArray)) :=
  perform (.fetchRead transaction maximumBytes)

def fetchClose (transaction : Handle) : Task effects (Except HostError Unit) :=
  perform (.fetchClose transaction)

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

def compute (computation : LeanWasm.Computation Input Output) (input : Input) :
    Task effects (Except HostError Output) := do
  let operation ← match computation.request input with
    | .ok value => pure value
    | .error message => return .error { code := .malformed, message }
  let .compute name payload := operation
    | return .error { code := .malformed, message := "Invalid computation operation" }
  match ← perform (.compute name payload) with
  | .error error => return .error error
  | .ok bytes => return match computation.result (.success 0 (.bytes bytes)) with
    | .ok value => .ok value
    | .error message => .error { code := .malformed, message }

def readFile (path : String) : Task effects (Except HostError ByteArray) :=
  perform (.readFile path)

def writeFile (path : String) (contents : ByteArray) : Task effects (Except HostError Unit) :=
  perform (.writeFile path contents)

def removeFile (path : String) : Task effects (Except HostError Unit) :=
  perform (.removeFile path)

def webSocketSend (socket : Handle) (data : LeanWasm.Browser.SocketData) : Task effects (Except HostError Unit) :=
  perform (.webSocketSend socket data)

def webSocketClose (socket : Handle) (code : UInt16 := 1000) (reason : String := "") : Task effects (Except HostError Unit) :=
  perform (.webSocketClose socket code reason)

def fileRead (file : Handle) (offset : UInt64 := 0) (maximumBytes : UInt64 := 1024 * 1024) :
    Task effects (Except HostError ByteArray) :=
  perform (.fileRead file offset maximumBytes)

def fileRelease (file : Handle) : Task effects (Except HostError Unit) :=
  perform (.fileRelease file)

def domQuery (selector : String) : Task effects (Except HostError (Option Handle)) :=
  perform (.domQuery selector)

def domCreate (tagName : String) : Task effects (Except HostError Handle) :=
  perform (.domCreate tagName)

def domCall (target : Handle) (operation : DomOperation) :
    Task effects (Except HostError (effects.Result (.domCall target operation))) :=
  perform (.domCall target operation)

def domRelease (target : Handle) : Task effects (Except HostError Unit) :=
  domCall target .release

structure Extension (Input Output : Type) extends LeanWasm.Extension Input Output

def Extension.call (extension : Extension Input Output) (input : Input) :
    Task effects (Except HostError Output) := do
  let operation ← match extension.toExtension.request input with
    | .ok value => pure value
    | .error message => return .error {code := .malformed, message}
  let .extension name (.bytes payload) := operation
    | return .error {code := .malformed, message := "Invalid binary extension operation"}
  match ← perform (.extension name (.bytes payload)) with
  | .error error => pure (.error error)
  | .ok value => pure <| match extension.toExtension.result (.success 0 (.bytes value)) with
    | .ok result => .ok result
    | .error message => .error {code := .malformed, message}

def Extension.callText (extension : Extension Input Output) (input : Input) :
    Task effects (Except HostError Output) := do
  match ← perform (.extension extension.name (.text (extension.input.encode input))) with
  | .error error => pure (.error error)
  | .ok value => pure <| match extension.output.decode value with
    | .ok result => .ok result
    | .error message => .error { code := .malformed, message }

end Web.Wasm.Browser
