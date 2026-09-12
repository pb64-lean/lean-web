import Worker.Bridge
import Compiler.Emit

namespace Web.Worker

def exports : Array Compiler.JavaScript.Export := #[
  ⟨``protocolVersion, "protocolVersion", #[]⟩,
  ⟨``workerName, "workerName", #[]⟩,
  ⟨``workerBody, "workerBody", #[]⟩,
  ⟨``workerTimeout, "workerTimeout", #[]⟩,
  ⟨``workerResponseLimit, "workerResponseLimit", #[]⟩,
  ⟨``workerTransfer, "workerTransfer", #[]⟩,
  ⟨``workerOutcome, "workerOutcome", #[]⟩,
  ⟨``workerFailure, "workerFailure", #[]⟩,
  ⟨``workerFailureKind, "workerFailureKind", #[]⟩,
  ⟨``workerServiceName, "workerServiceName", #[]⟩,
  ⟨``workerServiceRequestLimit, "workerServiceRequestLimit", #[]⟩,
  ⟨``workerServiceResponseLimit, "workerServiceResponseLimit", #[]⟩,
  ⟨``workerServiceRun, "workerServiceRun", #[]⟩,
  ⟨``workerResultKind, "workerResultKind", #[]⟩,
  ⟨``workerResultBody, "workerResultBody", #[]⟩
]

end Web.Worker
