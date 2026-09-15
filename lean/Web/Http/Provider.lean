import Http.Client
import Http.Protocol
import Compiler.CapabilityTypes

namespace Web.Http

private def headerValue (headers : HttpLean.Headers) : Codec.Value :=
  .array (headers.toList.map fun (name, value) => .array [.string name, .string value])

private def permissions (client : Client) : List String :=
  match client.authentication with | .anonymous => [] | .required permission => [permission]

private def retryName (retry : Remote.Retry) : String :=
  match retry with | .never => "never" | .read _ => "read" | .keyed _ => "keyed"

private def encodeOperation (operation : Operation) : Except String String := do
  let _ ← operation.client.prepare operation.request
  let client := operation.client
  let value := Codec.Value.object [
    ("format", .number "3"),
    ("method", .string operation.request.method),
    ("target", .string operation.request.url),
    ("headers", headerValue operation.request.headers),
    ("body", .string (Protocol.encodeBytes operation.request.body)),
    ("permissions", (Codec.list Codec.string).encode (permissions client)),
    ("timeout", Codec.natString.encode client.timeoutMs),
    ("cancellation", .string "abort"),
    ("retry", .string (retryName client.retry)),
    ("attempts", Codec.natString.encode client.retry.attempts),
    ("responseLimit", Codec.natString.encode client.responseByteLimit),
    ("targetLimit", Codec.natString.encode client.targetByteLimit),
    ("requestLimit", Codec.natString.encode client.requestByteLimit),
    ("headerLimit", Codec.natString.encode client.headerByteLimit),
    ("credentials", .string (match client.credentials with
      | .omit => "omit" | .sameOrigin => "same-origin" | .include => "include")),
    ("redirect", .string (match client.redirect with
      | .follow => "follow" | .error => "error" | .manual => "manual")),
    ("originPolicy", match client.originPolicy with
      | .sameOrigin => .array [.string "same-origin"]
      | .any => .array [.string "any"]
      | .allowed origins => .array [.string "allowed", (Codec.list Codec.string).encode origins.toList])]
  let headerBytes := operation.request.headers.foldl
    (fun total (name, value) => total + name.utf8ByteSize + value.utf8ByteSize + 8) 0
  let bytes := 1024 + 6 * (operation.request.body.size * 2 + operation.request.method.utf8ByteSize +
    operation.request.url.utf8ByteSize + headerBytes +
    ((permissions client).map String.utf8ByteSize).sum +
    (match client.originPolicy with
      | .allowed origins => (origins.toList.map String.utf8ByteSize).sum | _ => 0) +
    ([client.timeoutMs, client.retry.attempts, client.responseByteLimit, client.targetByteLimit,
      client.requestByteLimit, client.headerByteLimit].map (fun value => (toString value).utf8ByteSize)).sum)
  (Codec.serialize value (Protocol.jsonLimits bytes)).mapError fun error => reprStr error.kind

private def decodeHeaders (value : Codec.Value) (limit : Nat) : Except String HttpLean.Headers := do
  let .array fields := value | throw "Invalid HTTP response headers"
  let headers ← fields.mapM fun value => do
    let .array [.string name, .string value] := value | throw "Invalid HTTP response header"
    pure (name, value)
  (HttpLean.Validation.validateHeaders headers { maxBytes := some limit }).mapError
    fun _ => "Invalid HTTP response headers"
  return headers.toArray

private def decodeResponse (operation : Operation) (text : String) : Except String Response := do
  let client := operation.client
  let limit := 1024 + 2 * client.responseByteLimit + 6 * client.headerByteLimit
  let .array [.string "response", status, headers, .string body, .string url, .string statusText, .string kind] ← Protocol.checkedJson text limit
    | throw "Invalid HTTP response payload"
  let status ← Codec.natString.decode status |>.mapError fun error => reprStr error.kind
  let responseType ← match kind with
    | "basic" => pure ResponseType.basic | "cors" => pure .cors | "default" => pure .default
    | "error" => pure .error | "opaque" => pure .opaque | "opaqueredirect" => pure .opaqueRedirect
    | _ => throw "Invalid Fetch response type"
  unless (responseType.filtered && status == 0) ||
      (!responseType.filtered && 200 ≤ status && status < 600) do throw "Invalid HTTP response status"
  let headers ← decodeHeaders headers client.headerByteLimit
  let body ← Protocol.decodeBytes body client.responseByteLimit
  if responseType.filtered && (!headers.isEmpty || !body.isEmpty || !statusText.isEmpty) then
    throw "Filtered Fetch response contains inaccessible metadata"
  if !responseType.filtered then
    (HttpLean.Validation.validateResponseBody status body.size
      { maxBodyBytes := some client.responseByteLimit }).mapError fun _ => "Invalid HTTP response body"
  if operation.request.method.toUpper == "HEAD" && !body.isEmpty then
    throw "HEAD response must have an empty body"
  return { status, headers, body, url, statusText, responseType }

def provider : Compiler.Capability.Provider effects .browser where
  encode := encodeOperation
  success := decodeResponse
  failure operation := Protocol.decodeFailure operation.client.responseByteLimit

end Web.Http
