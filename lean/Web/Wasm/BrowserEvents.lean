import Wasm.Effect
import Browser.EventCodec

namespace Web.Wasm.Browser.Events

abbrev Snapshot := Web.Browser.EventInput

namespace Snapshot

def decode (source : String) : Except String Snapshot := do
  let value ← Web.Codec.parse source |>.mapError reprStr
  Web.Browser.EventInput.decode value

end Snapshot

structure Rectangle where
  x : Float
  y : Float
  width : Float
  height : Float
  top : Float
  right : Float
  bottom : Float
  left : Float
  deriving Repr

structure BoxSize where
  inlineSize : Float
  blockSize : Float
  deriving Repr

structure MediaQuerySnapshot where
  «matches» : Bool
  media : String
  deriving Repr

structure ResizeSnapshot where
  contentRect : Rectangle
  contentBoxSize : Array BoxSize
  borderBoxSize : Array BoxSize
  devicePixelContentBoxSize : Array BoxSize
  deriving Repr

structure IntersectionSnapshot where
  time : Float
  isIntersecting : Bool
  intersectionRatio : Float
  boundingClientRect : Rectangle
  intersectionRect : Rectangle
  rootBounds : Option Rectangle
  deriving Repr

inductive WebSocketEvent where
  | opened (socket : LeanWasm.Browser.Handle) (protocol : String)
  | message (data : LeanWasm.Browser.SocketData)
  | closed (code : UInt16) (reason : String) (wasClean : Bool)

inductive SourceTarget where
  | element (selector : String)
  | document
  | window
  deriving BEq, Repr

inductive Source where
  | event (target : SourceTarget) (eventType : String) (options : LeanWasm.Application.EventOptions := {})
  | mediaQuery (query : String)
  | resize (selector : String) (box : LeanWasm.Application.ResizeBox := .content)
  | intersection (selector : String) (rootSelector : Option String := none)
      (rootMargin : String := "0px") (thresholds : Array Float := #[0])
  | webSocket (url : String) (protocols : Array String := #[])
  | extension (name payload : String)
  deriving BEq, Repr

def Source.Result : Source → Type
  | .event .. => Snapshot
  | .mediaQuery _ => MediaQuerySnapshot
  | .resize .. => ResizeSnapshot
  | .intersection .. => IntersectionSnapshot
  | .webSocket .. => WebSocketEvent
  | .extension .. => String

def effects : EffectSig where
  Operation := Source
  Result := Source.Result
  Error _ := String

private def selector : SourceTarget → String
  | .element value => value
  | .document => LeanWasm.Application.Subscription.documentSelector
  | .window => LeanWasm.Application.Subscription.windowSelector

def Source.host : Source → LeanWasm.Application.SubscriptionSource
  | .event target eventType options => .dom (selector target) eventType options
  | .mediaQuery query => .mediaQuery query
  | .resize selector box => .resize selector box
  | .intersection selector root margin thresholds => .intersection selector root margin thresholds
  | .webSocket url protocols => .webSocket url protocols
  | .extension name payload => .extension name payload

private def number (value : Lean.Json) : Except String Float := do
  let value := (← value.getNum?).toFloat
  unless value.isFinite do throw "Subscription geometry must be finite"
  pure value

private def field (value : Lean.Json) (name : String) := value.getObjVal? name

private def rectangle (value : Lean.Json) : Except String Rectangle := do
  return {
    x := ← number (← field value "x"), y := ← number (← field value "y"),
    width := ← number (← field value "width"), height := ← number (← field value "height"),
    top := ← number (← field value "top"), right := ← number (← field value "right"),
    bottom := ← number (← field value "bottom"), left := ← number (← field value "left") }

private def boxSizes (value : Lean.Json) : Except String (Array BoxSize) := do
  (← value.getArr?).mapM fun value => do
    return { inlineSize := ← number (← field value "inlineSize"), blockSize := ← number (← field value "blockSize") }

private def webSocketEvent (value : Lean.Json) (attachments : Option (Array ByteArray)) : Except String WebSocketEvent := do
  match ← (← field value "kind").getStr? with
  | "open" =>
    let socket ← field value "socket"
    let slot ← (← field socket "slot").getNat?
    let generation ← (← field socket "generation").getNat?
    unless slot ≤ 4294967295 && generation ≤ 4294967295 do throw "Invalid WebSocket handle"
    return .opened ⟨slot.toUInt32, generation.toUInt32⟩ (← (← field value "protocol").getStr?)
  | "message" =>
    let data ← field value "data"
    let payload ← field data "value"
    match ← (← field data "kind").getStr? with
    | "text" => return .message (.text (← payload.getStr?))
    | "bytes" =>
      let bytes ← match attachments with
        | none => LeanWasm.Browser.Wire.decodeBase64Url (← payload.getStr?)
        | some attachments => LeanWasm.Packet.bytes (← LeanWasm.Json.Parser.parse payload.compress) attachments
      return .message (.bytes bytes)
    | _ => throw "Invalid WebSocket data kind"
  | "close" =>
    let code ← (← field value "code").getNat?
    unless code ≤ 65535 do throw "Invalid WebSocket close code"
    return .closed code.toUInt16 (← (← field value "reason").getStr?) (← (← field value "wasClean").getBool?)
  | _ => throw "Invalid WebSocket event kind"

private def payloadText (source : Source) (payload : LeanWasm.Application.EventPayload) : Except String String :=
  match source with
  | .webSocket .. => LeanWasm.Application.Codec.rawJson.decode payload.source
  | _ => LeanWasm.Application.Codec.rawJson.decodePayload payload.source payload.attachments

private def decodeValue (source : Source) (sourceText : String) (value : Lean.Json)
    (attachments : Option (Array ByteArray)) : Except String source.Result :=
  match source with
  | .event .. => Snapshot.decode sourceText
  | .mediaQuery _ => do return { «matches» := ← (← field value "matches").getBool?, media := ← (← field value "media").getStr? }
  | .resize .. => do return {
      contentRect := ← rectangle (← field value "contentRect"),
      contentBoxSize := ← boxSizes (← field value "contentBoxSize"),
      borderBoxSize := ← boxSizes (← field value "borderBoxSize"),
      devicePixelContentBoxSize := ← boxSizes (← field value "devicePixelContentBoxSize") }
  | .intersection .. => do
    let bounds ← field value "rootBounds"
    return {
      time := ← number (← field value "time"), isIntersecting := ← (← field value "isIntersecting").getBool?,
      intersectionRatio := ← number (← field value "intersectionRatio"),
      boundingClientRect := ← rectangle (← field value "boundingClientRect"),
      intersectionRect := ← rectangle (← field value "intersectionRect"),
      rootBounds := ← if bounds == .null then pure none else some <$> rectangle bounds }
  | .webSocket .. => webSocketEvent value attachments
  | .extension .. => pure sourceText

def Source.decode (source : Source) (payload : LeanWasm.Application.EventPayload) : Except String source.Result := do
  let sourceText ← payloadText source payload
  decodeValue source sourceText (← Lean.Json.parse sourceText) payload.attachments

def interpreter : EffectInterpreter effects where
  task _ := throw "Browser events are subscription sources"
  subscription operation := return {
    source := operation.host
    decode := fun
      | .ok source => return .ok (← operation.decode source)
      | .error error => return .error error.message
  }

def element (selector eventType : String) (options : LeanWasm.Application.EventOptions := {}) : Source :=
  .event (.element selector) eventType options

def document (eventType : String) (options : LeanWasm.Application.EventOptions := {}) : Source :=
  .event .document eventType options

def window (eventType : String) (options : LeanWasm.Application.EventOptions := {}) : Source :=
  .event .window eventType options

def mediaQuery := Source.mediaQuery
def resize := Source.resize
def intersection := Source.intersection
def webSocket := Source.webSocket
def extension := Source.extension

def subscribe (source : Source) (success : source.Result → Msg) (failure : String → Msg) :
    Subscription effects Msg :=
  { operation := source, success, failure }

end Web.Wasm.Browser.Events
