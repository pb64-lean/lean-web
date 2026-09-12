import Remote.Bridge
import Compiler.Emit

namespace Web.Remote

def exports : Array Compiler.JavaScript.Export := #[
  ⟨``remoteMethod, "remoteMethod", #[]⟩,
  ⟨``remoteTarget, "remoteTarget", #[]⟩,
  ⟨``remoteContentType, "remoteContentType", #[]⟩,
  ⟨``remoteBody, "remoteBody", #[]⟩,
  ⟨``remoteKey, "remoteKey", #[]⟩,
  ⟨``remoteAuthentication, "remoteAuthentication", #[]⟩,
  ⟨``remoteTimeout, "remoteTimeout", #[]⟩,
  ⟨``remoteCancellation, "remoteCancellation", #[]⟩,
  ⟨``remoteRetry, "remoteRetry", #[]⟩,
  ⟨``remoteAttempts, "remoteAttempts", #[]⟩,
  ⟨``remoteResponseLimit, "remoteResponseLimit", #[]⟩,
  ⟨``remoteTargetLimit, "remoteTargetLimit", #[]⟩,
  ⟨``remoteResponseMake, "remoteResponseMake", #[]⟩,
  ⟨``remoteNetwork, "remoteNetwork", #[]⟩,
  ⟨``remoteTimeoutFailure, "remoteTimeoutFailure", #[]⟩,
  ⟨``remoteCancelled, "remoteCancelled", #[]⟩,
  ⟨``remoteResponseLimitFailure, "remoteResponseLimitFailure", #[]⟩,
  ⟨``remotePolicyFailure, "remotePolicyFailure", #[]⟩
]

end Web.Remote
