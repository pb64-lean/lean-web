import Server.JavaScript.Bridge
import Compiler.Emit

namespace Web.Server.JavaScript

def serverCompilerRevision : String := Compiler.Pinned.supportedRevision

def exports : Array Compiler.JavaScript.Export := #[
  ⟨``serverCompilerRevision, "serverCompilerRevision", #[]⟩,
  ⟨``serverBridgeFormat, "serverBridgeFormat", #[]⟩,
  ⟨``serverManifestJson, "serverManifestJson", #[]⟩,
  ⟨``serverLimitsMake, "serverLimitsMake", #[]⟩,
  ⟨``serverLimitsValid, "serverLimitsValid", #[]⟩,
  ⟨``serverSecurityMake, "serverSecurityMake", #[]⟩,
  ⟨``serverSecurityValid, "serverSecurityValid", #[]⟩,
  ⟨``serverAnonymous, "serverAnonymous", #[]⟩,
  ⟨``serverAnonymousCookie, "serverAnonymousCookie", #[]⟩,
  ⟨``serverHeaderAuthority, "serverHeaderAuthority", #[]⟩,
  ⟨``serverCookieAuthority, "serverCookieAuthority", #[]⟩,
  ⟨``serverRequestValidate, "serverRequestValidate", #[]⟩,
  ⟨``serverRequestValue, "serverRequestValue", #[]⟩,
  ⟨``serverRequestErrors, "serverRequestErrors", #[]⟩,
  ⟨``serverRequestMethod, "serverRequestMethod", #[]⟩,
  ⟨``serverRequestTarget, "serverRequestTarget", #[]⟩,
  ⟨``serverRequestRawTarget, "serverRequestRawTarget", #[]⟩,
  ⟨``serverRequestHeaderNames, "serverRequestHeaderNames", #[]⟩,
  ⟨``serverRequestHeaderValues, "serverRequestHeaderValues", #[]⟩,
  ⟨``serverRequestBody, "serverRequestBody", #[]⟩,
  ⟨``serverResponseValidate, "serverResponseValidate", #[]⟩,
  ⟨``serverResponseMake, "serverResponseMake", #[]⟩,
  ⟨``serverResponseValue, "serverResponseValue", #[]⟩,
  ⟨``serverResponseErrors, "serverResponseErrors", #[]⟩,
  ⟨``serverResponseStatus, "serverResponseStatus", #[]⟩,
  ⟨``serverResponseNames, "serverResponseNames", #[]⟩,
  ⟨``serverResponseValues, "serverResponseValues", #[]⟩,
  ⟨``serverResponseBody, "serverResponseBody", #[]⟩,
  ⟨``serverSecurityErrors, "serverSecurityErrors", #[]⟩,
  ⟨``serverFailureMake, "serverFailureMake", #[]⟩,
  ⟨``serverFailureResponse, "serverFailureResponse", #[]⟩,
  ⟨``serverEndpointInput, "serverEndpointInput", #[]⟩,
  ⟨``serverEndpointResponse, "serverEndpointResponse", #[]⟩,
  ⟨``serverEndpointTimeout, "serverEndpointTimeout", #[]⟩,
  ⟨``serverEndpointPath, "serverEndpointPath", #[]⟩,
  ⟨``serverResultValues, "serverResultValues", #[]⟩,
  ⟨``serverResultErrors, "serverResultErrors", #[]⟩,
  ⟨``serverTaskKind, "serverTaskKind", #[0]⟩,
  ⟨``serverTaskValues, "serverTaskValues", #[0]⟩,
  ⟨``serverTaskRequests, "serverTaskRequests", #[0]⟩,
  ⟨``serverTaskOperation, "serverTaskOperation", #[0]⟩,
  ⟨``serverTaskSuccess, "serverTaskSuccess", #[0]⟩,
  ⟨``serverTaskError, "serverTaskError", #[0]⟩
]

end Web.Server.JavaScript
