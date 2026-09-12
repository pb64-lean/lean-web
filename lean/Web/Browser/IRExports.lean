import Browser.IR
import Compiler.Emit

namespace Web.Browser

def irExports : Array Compiler.JavaScript.Export := #[
  ⟨``irFormat, "irFormat", #[]⟩,
  ⟨``preparedStep, "preparedStep", #[0]⟩,
  ⟨``preparedPatch, "preparedPatch", #[0]⟩,
  ⟨``irHtml, "irHtml", #[]⟩,
  ⟨``irKind, "irKind", #[]⟩,
  ⟨``irChildren, "irChildren", #[]⟩,
  ⟨``irSource, "irSource", #[]⟩,
  ⟨``irTemplateIdentity, "irTemplateIdentity", #[]⟩,
  ⟨``irTemplateContext, "irTemplateContext", #[]⟩,
  ⟨``elementLocalName, "elementLocalName", #[]⟩,
  ⟨``elementNamespace, "elementNamespace", #[]⟩,
  ⟨``patchKind, "patchKind", #[]⟩,
  ⟨``patchReplacement, "patchReplacement", #[]⟩,
  ⟨``patchText, "patchText", #[]⟩,
  ⟨``patchAttributesChanged, "patchAttributesChanged", #[]⟩,
  ⟨``patchPropertiesChanged, "patchPropertiesChanged", #[]⟩,
  ⟨``patchEventsChanged, "patchEventsChanged", #[]⟩,
  ⟨``patchFields, "patchFields", #[]⟩,
  ⟨``patchChildren, "patchChildren", #[]⟩,
  ⟨``patchKeys, "patchKeys", #[]⟩
]

end Web.Browser
