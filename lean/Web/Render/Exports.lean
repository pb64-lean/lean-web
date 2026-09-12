import Render.Browser
import Compiler.Emit

namespace Web.Render

def exports : Array Compiler.JavaScript.Export := #[
  ⟨``envelopeDecoded, "envelopeDecoded", #[]⟩,
  ⟨``envelopeMode, "envelopeMode", #[]⟩,
  ⟨``envelopeInitial, "envelopeInitial", #[]⟩,
  ⟨``envelopeSnapshots, "envelopeSnapshots", #[]⟩,
  ⟨``envelopePaths, "envelopePaths", #[]⟩,
  ⟨``envelopeBuild, "envelopeBuild", #[]⟩,
  ⟨``envelopeAbi, "envelopeAbi", #[]⟩,
  ⟨``envelopeProtocol, "envelopeProtocol", #[]⟩,
  ⟨``envelopeSchema, "envelopeSchema", #[]⟩,
  ⟨``envelopeRoot, "envelopeRoot", #[]⟩,
  ⟨``envelopeTemplate, "envelopeTemplate", #[]⟩,
  ⟨``envelopeView, "envelopeView", #[]⟩,
  ⟨``restoredStates, "restoredStates", #[]⟩]

end Web.Render
