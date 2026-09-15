import Http.Http

open Web

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def rejected (value : Except α β) : Bool :=
  match value with | .error _ => true | .ok _ => false

private def request : HttpLean.Request := {
  method := "POST"
  url := "/api/items?empty=&flag"
  headers := #[("Content-Type", "application/octet-stream"), ("X-Tag", "first"), ("X-Tag", "second")]
  body := ⟨#[0, 127, 128, 255]⟩ }

def main : IO Unit := do
  let client : Http.Client := { responseByteLimit := 8, headerByteLimit := 256 }
  let .ok operation := client.prepare request | throw (IO.userError "HTTP preparation failed")
  let .ok encoded := Http.provider.encode operation | throw (IO.userError "HTTP encoding failed")
  let .ok (.object fields) := Http.Protocol.checkedJson encoded 8192
    | throw (IO.userError "HTTP operation must be an object")
  check (fields.length == 17) "HTTP operation field count"
  check (fields.lookup "format" == some (.number "3")) "HTTP operation format"
  check (fields.lookup "body" == some (.string "007f80ff")) "HTTP request retains binary bytes"
  check (fields.lookup "headers" == some (.array [
    .array [.string "Content-Type", .string "application/octet-stream"],
    .array [.string "X-Tag", .string "first"], .array [.string "X-Tag", .string "second"]]))
    "HTTP request retains header order and repeated headers"
  let received := "[\"response\",\"422\",[[\"content-type\",\"application/octet-stream\"],[\"x-tag\",\"first\"],[\"x-tag\",\"second\"]],\"007f80ff\",\"\",\"\",\"default\"]"
  let .ok response := Http.provider.success operation received | throw (IO.userError "HTTP response decoding failed")
  check (response.status == 422 && response.body == request.body &&
    response.headers == #[("content-type", "application/octet-stream"), ("x-tag", "first"), ("x-tag", "second")])
    "HTTP error status returns a complete response"
  let result := (client.send request).run (effects := Http.effects) 1 fun _ => .ok response
  check (match result with | some (.ok value) => value.status == 422 | _ => false) "HTTP task returns transport response"
  let failed := (client.send request).run (effects := Http.effects) 1 fun _ => .error Remote.TransportFailure.timeout
  check (match failed with | some (.error .timeout) => true | _ => false) "HTTP task retains transport failure"
  for text in [
      "[\"response\",\"199\",[],\"\",\"\",\"\",\"default\"]", "[\"response\",\"600\",[],\"\",\"\",\"\",\"default\"]",
      "[\"response\",\"0200\",[],\"\",\"\",\"\",\"default\"]", "[\"response\",\"200\",[],\"f\",\"\",\"\",\"default\"]",
      "[\"response\",\"200\",[],\"GG\",\"\",\"\",\"default\"]", "[\"response\",\"200\",[],\"000102030405060708\",\"\",\"\",\"default\"]",
      "[\"response\",\"204\",[],\"00\",\"\",\"\",\"default\"]", "[\"response\",\"205\",[],\"00\",\"\",\"\",\"default\"]",
      "[\"response\",\"304\",[],\"00\",\"\",\"\",\"default\"]", "[\"response\",\"200\",[[\"bad name\",\"x\"]],\"\",\"\",\"\",\"default\"]",
      "[\"response\",\"200\",[[\"x\",\"bad\\r\\nvalue\"]],\"\",\"\",\"\",\"default\"]"] do
    check (rejected (Http.provider.success operation text)) "HTTP malformed response rejected"
  check (!rejected (Http.provider.success operation "[\"response\",\"200\",[[\"content-length\",\"0\"]],\"\",\"\",\"\",\"default\"]"))
    "HTTP received framing headers are retained"
  for (text, expected) in [
      ("[\"network\",\"offline\"]", Remote.TransportFailure.network "offline"),
      ("[\"timeout\"]", .timeout), ("[\"cancelled\"]", .cancelled),
      ("[\"responseLimit\",\"8\"]", .responseLimit 8), ("[\"policy\",\"denied\"]", .policy "denied")] do
    check (match Http.provider.failure operation text with | .ok value => BEq.beq (α := Remote.TransportFailure) value expected | _ => false)
      "HTTP failure decoding"
  check (rejected (Http.provider.failure operation "[\"responseLimit\",\"9\"]")) "HTTP response limit mismatch"
  for invalid in [
      { request with method := "bad method" }, { request with method := "TRACE" },
      { request with method := "get" }, { request with url := "//other.example/path" },
      { request with url := "/path#fragment" }, { request with url := "/path\\other" },
      { request with headers := #[("x", "bad\nvalue")] }] do
    check (rejected (client.prepare invalid)) "HTTP invalid request rejected before dispatch"
    check (match (client.send invalid).run (effects := Http.effects) 0 (fun _ => .error Remote.TransportFailure.timeout) with
      | some (.error (.policy _)) => true | _ => false) "HTTP invalid request performs no effect"
  check (rejected (({ client with requestByteLimit := 3 }).prepare request)) "HTTP request body limit"
  check (rejected (({ client with headerByteLimit := 1 }).prepare request)) "HTTP header limit"
  check (rejected (({ client with timeoutMs := 0 }).prepare request)) "HTTP timeout validation"
  check (rejected (({ client with retry := .read 2 }).prepare request)) "HTTP read retry excludes mutations"
  check (rejected (({ client with retry := .keyed 2 }).prepare request)) "HTTP mutation retry requires a key"
  let keyed := { request with headers := request.headers.push ("idempotency-key", "item-42") }
  check (!rejected (({ client with retry := .keyed 2 }).prepare keyed)) "HTTP keyed retry accepts a mutation"
  check (rejected (({ client with retry := .keyed 2 }).prepare
    { keyed with headers := keyed.headers.push ("Idempotency-Key", "item-43") })) "HTTP keyed retry rejects duplicate keys"
  for method in ["GET", "HEAD", "OPTIONS"] do
    check (!rejected (({ client with retry := .read 2 }).prepare { request with method, body := .empty }))
      "HTTP read retries accept safe methods"
  let std := Std.Http.Request.new.method .post |>.uri! "/api/items?"
    |>.header! "Content-Type" "application/octet-stream" |>.body request.body
  let .ok converted := Http.requestOfStd std | throw (IO.userError "Std HTTP conversion failed")
  check (converted.method == "POST" && converted.url == "/api/items?" && converted.body == request.body &&
    converted.headers == #[("content-type", "application/octet-stream")]) "Std request conversion preserves empty query"
  check (match (client.sendStd std).run (effects := Http.effects) 1 (fun _ => .ok response) with
    | some (.ok result) => result.status == 422 | _ => false) "Std request sends through generic client"
  check (rejected (Http.requestOfStd (Std.Http.Request.options .asteriskForm |>.body ByteArray.empty)))
    "Std asterisk target rejected"
  check (rejected (Http.requestOfStd (Std.Http.Request.new.uri! "example.com:443" |>.body ByteArray.empty)))
    "Std authority target rejected"
  let bytes : ByteArray := ⟨(List.range 256).toArray.map UInt8.ofNat⟩
  check (match Http.Protocol.decodeBytes (Http.Protocol.encodeBytes bytes) 256 with
    | .ok result => result == bytes | .error _ => false) "HTTP binary encoding covers every byte"
