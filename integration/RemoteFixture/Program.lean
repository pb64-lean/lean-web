import Remote.Remote

namespace Web.Integration.RemoteFixture

open Remote

def endpoint (mode : String) : Endpoint (Nat × String) Nat String where
  path := "/api/" ++ mode
  method := if mode == "get" || mode == "read-retry" then .get else .post
  request := ⟨"input", 1, Codec.pair Codec.nat Codec.string⟩
  response := ⟨"output", 1, Codec.nat⟩
  error := ⟨"problem", 1, Codec.string⟩
  authentication := if mode == "auth" then .required "counter.write" else .anonymous
  timeoutMs := if mode == "timeout" then 30 else 2000
  retry := if mode == "retry" then .keyed 3 else if mode == "read-retry" then .read 3 else .never
  requestLimits := { maxBytes := 512 }
  responseLimits := { maxBytes := 512 }

def phaseName : Phase → String
  | .request => "request" | .response => "response" | .application => "application"

def failureName : Failure String → String
  | .configuration _ => "configuration"
  | .transport (.network _) => "transport"
  | .transport .timeout => "timeout"
  | .transport .cancelled => "cancelled"
  | .transport (.responseLimit _) => "response-limit"
  | .transport (.limit _) => "limit"
  | .transport (.policy _) => "policy"
  | .encode _ => "encode"
  | .status status => "status:" ++ toString status
  | .mediaType status => "media-type:" ++ toString status
  | .decode phase error => "decode:" ++ phaseName phase ++ ":" ++ reprStr error.kind
  | .version phase => "version:" ++ phaseName phase
  | .application status error => "application:" ++ toString status ++ ":" ++ error

def summarize (result : Except (Failure String) Nat) : Array String :=
  match result with | .ok value => #["ok", toString value] | .error error => #["error", failureName error]

def task (mode : String) (count : Nat) (key : String) : Task effects (Array String) := do
  if mode == "refined" then
    let base := endpoint mode
    let refined : Endpoint (Nat × String) { value : Nat // value ≤ 100 } String :=
      { base with response := ⟨"output", 1, Codec.refined Codec.nat (· ≤ 100) "count-limit"⟩ }
    let result ← call refined (count, "🦀é")
    return summarize (result.map (·.val))
  else
    return summarize (← call (endpoint mode) (count, "🦀é") (if key.isEmpty then none else some key))

def serverAccept (mode method target contentType : String) (body : ByteArray)
    (key : String) (hasKey : Bool) (authorized : Nat) : Array String :=
  let authorize : Authentication → Authorization := fun auth =>
    match auth with
    | .anonymous => .allow
    | .required _ => if authorized == 1 then .allow else if authorized == 2 then .forbidden else .unauthenticated
  match (endpoint mode).decodeRequest authorize ⟨method, target, contentType, body, if hasKey then some key else none⟩ with
  | .ok (count, note) => #["ok", toString count, note]
  | .error error => #["error", reprStr error]

def responseText (count : Nat) (version : Nat := 1) : String :=
  match ({ (endpoint "echo").response with version }).encode count with | .ok text => text | .error _ => "invalid"

def applicationText (message : String) (version : Nat := 1) : String :=
  match ({ (endpoint "echo").error with version }).encode message with | .ok text => text | .error _ => "invalid"

def inspect (status : Nat) (contentType : String) (body : ByteArray) : Array String :=
  summarize ((endpoint "echo").decodeResponse ⟨status, contentType, body⟩)

def corpus : Array (Nat × String × ByteArray) := #[
  (200, "application/json", (responseText 9007199254740993123456789).toUTF8),
  (201, "Application/JSON; Charset=UTF-8", (responseText 3).toUTF8),
  (500, "application/json", (responseText 1).toUTF8),
  (422, "application/json", (applicationText "denied 🦀").toUTF8),
  (422, "application/json", (responseText 1).toUTF8),
  (200, "application/json", (responseText 1 2).toUTF8),
  (422, "application/json", (applicationText "denied" 2).toUTF8),
  (200, "text/html", (responseText 1).toUTF8),
  (204, "application/json", ByteArray.empty),
  (200, "application/json", "{".toUTF8),
  (200, "application/json", ⟨#[0xC0, 0xAF]⟩),
  (200, "application/json", "{\"schema\":\"output\",\"version\":\"1\",\"value\":{\"$nat\":\"1\"},\"value\":null}".toUTF8),
  (200, "application/json", (String.ofList (List.replicate 513 ' ')).toUTF8),
  (requestVersionResponse.status, requestVersionResponse.contentType, requestVersionResponse.body),
  (409, requestVersionResponse.contentType, "{}".toUTF8),
  (409, "application/json", (applicationText "conflict").toUTF8)]

def versionFailureText : String := String.fromUTF8! requestVersionResponse.body

def corpusResults : Array (Array String) := corpus.map fun (status, contentType, body) => inspect status contentType body

end Web.Integration.RemoteFixture
