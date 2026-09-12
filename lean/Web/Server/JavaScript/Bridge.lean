import Server.Task

namespace Web.Server.JavaScript

def serverBridgeFormat : Nat := 1

def serverManifestJson (bytes : ByteArray) (maxBytes maxCollection : Nat) : Array String :=
  let limits : Codec.Limits := { maxBytes, maxCollection }
  ((Codec.parseUtf8 bytes limits).bind (fun value => Codec.serialize value limits)).toOption.toArray

def serverLimitsMake (requestBytes responseBytes targetBytes targetSegments queryPairs
    headers headerBytes timeoutMs : Nat) : Limits :=
  { requestBytes, responseBytes, target := ⟨targetBytes, targetSegments, queryPairs⟩,
    headers, headerBytes, timeoutMs }

def serverLimitsValid (limits : Limits) : Bool := limits.validate.isOk
def serverSecurityMake (origin : String) (requireCookieOrigin : Bool) : Security :=
  ⟨origin, requireCookieOrigin⟩
def serverSecurityValid (security : Security) : Bool := security.validate.isOk
def serverAnonymous : Authority := {}
def serverAnonymousCookie : Authority := { credential := .cookie }
def serverHeaderAuthority (subject : String) (permissions : Array String) : Authority :=
  { session := some ⟨subject, permissions.toList, none⟩, credential := .header }
def serverCookieAuthority (subject : String) (permissions csrfTokens : Array String) : Authority :=
  { session := some ⟨subject, permissions.toList, csrfTokens[0]?⟩, credential := .cookie }

def serverRequestValidate (limits : Limits) (method target : String)
    (names values : Array String) (body : ByteArray) : Except Failure Request := do
  unless names.size == values.size do throw .headers
  (RawRequest.mk method target (names.toList.zip values.toList) body).validate limits

def serverRequestValue : Except Failure Request → Array Request
  | .ok value => #[value]
  | .error _ => #[]
def serverRequestErrors : Except Failure Request → Array Failure
  | .ok _ => #[]
  | .error error => #[error]
def serverRequestMethod (request : Request) : String := request.method
def serverRequestTarget (request : Request) : String := request.target.print
def serverRequestRawTarget (request : Request) : String := request.rawTarget
def serverRequestHeaderNames (request : Request) : Array String := (request.headers.map Prod.fst).toArray
def serverRequestHeaderValues (request : Request) : Array String := (request.headers.map Prod.snd).toArray
def serverRequestBody (request : Request) : ByteArray := request.body

def serverResponseValidate (limits : Limits) (response : Response) : Except Failure Response :=
  response.validate limits
def serverResponseMake (status : Nat) (names values : Array String) (body : ByteArray) : Response :=
  { status := if names.size == values.size then status else 0,
    headers := names.toList.zip values.toList, body }
def serverResponseValue : Except Failure Response → Array Response
  | .ok value => #[value]
  | .error _ => #[]
def serverResponseErrors : Except Failure Response → Array Failure
  | .ok _ => #[]
  | .error error => #[error]
def serverResponseStatus (response : Response) : Nat := response.status
def serverResponseNames (response : Response) : Array String := (response.headers.map Prod.fst).toArray
def serverResponseValues (response : Response) : Array String := (response.headers.map Prod.snd).toArray
def serverResponseBody (response : Response) : ByteArray := response.body

def serverSecurityErrors (security : Security) (authority : Authority) (request : Request) : Array Failure :=
  match security.check authority request with
  | .ok () => #[]
  | .error error => #[error]

def serverFailureMake : String → Failure
  | "configuration" => .configuration
  | "method" => .method
  | "target" => .target
  | "headers" => .headers
  | "mediaType" => .mediaType
  | "payload" => .payload
  | "idempotencyKey" => .idempotencyKey
  | "version" => .version
  | "requestLimit" => .requestLimit
  | "responseLimit" => .responseLimit
  | "response" => .response
  | "unauthenticated" => .unauthenticated
  | "forbidden" => .forbidden
  | "csrf" => .csrf
  | "timeout" => .timeout
  | "cancelled" => .cancelled
  | _ => .internal

def serverFailureResponse (failure : Failure) : Response :=
  (failure.toResponse.validate {}).toOption.getD Failure.internal.toResponse

def serverEndpointInput (description : Remote.Endpoint Input Output ApplicationError)
    (authority : Authority) (request : Request) : Except Failure Input :=
  endpointInput description authority request
def serverEndpointResponse (description : Remote.Endpoint Input Output ApplicationError)
    (result : Except (Nat × ApplicationError) Output) : Except Failure Response :=
  endpointResponse description result
def serverEndpointTimeout (description : Remote.Endpoint Input Output ApplicationError) : Nat := description.timeoutMs
def serverEndpointPath (description : Remote.Endpoint Input Output ApplicationError) : String := description.path

def serverResultValues : Except Failure α → Array α
  | .ok value => #[value]
  | .error _ => #[]
def serverResultErrors : Except Failure α → Array Failure
  | .ok _ => #[]
  | .error error => #[error]

structure TaskRequest (effects : EffectSig) (α : Type) where
  operation : effects.Operation
  resume : effects.Outcome operation → Task effects α

def serverTaskKind : Task effects α → String
  | .pure _ => "pure"
  | .request .. => "request"
def serverTaskValues : Task effects α → Array α
  | .pure value => #[value]
  | .request .. => #[]
def serverTaskRequests : Task effects α → Array (TaskRequest effects α)
  | .pure _ => #[]
  | .request operation resume => #[⟨operation, resume⟩]
def serverTaskOperation (request : TaskRequest effects α) : effects.Operation := request.operation
def serverTaskSuccess (request : TaskRequest effects α) (value : effects.Result request.operation) : Task effects α :=
  request.resume (.ok value)
def serverTaskError (request : TaskRequest effects α) (error : effects.Error request.operation) : Task effects α :=
  request.resume (.error error)

end Web.Server.JavaScript
