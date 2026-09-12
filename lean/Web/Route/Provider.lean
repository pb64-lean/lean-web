import Route.Navigation
import Codec.Model
import Compiler.CapabilityTypes

namespace Web.Route

private def jsonLimits (text : String) : Codec.Limits :=
  { maxBytes := text.utf8ByteSize, maxStringBytes := text.utf8ByteSize, maxDepth := 4, maxCollection := 8, maxNodes := 16 }

private def decodeJson (codec : Codec α) (text : String) : Except String α :=
  (Codec.decodeText codec text (jsonLimits text)).mapError fun error => reprStr error.kind

private def locationCodec : Codec Location :=
  Codec.transform (Codec.pair Codec.natString (Codec.pair Codec.string (Codec.option Codec.string)))
    (fun location => (location.sequence, location.target, location.fragment))
    (fun (sequence, target, fragment) => .ok ⟨sequence, target, fragment⟩)

private def encodeNavigation (operation : NavigationOperation) : Except String String :=
  let (value, size) := match operation with
    | .current => (Codec.Value.array [.string "current"], 64)
    | .changes => (.array [.string "changes"], 64)
    | .committed sequence => (.array [.string "committed", Codec.natString.encode sequence], 64 + (toString sequence).utf8ByteSize)
    | .navigate mode target fragment =>
      (.array [.string "navigate", .string (match mode with | .push => "push" | .replace => "replace"),
        .string target, (Codec.option Codec.string).encode fragment],
        128 + 6 * (target.utf8ByteSize + (fragment.getD "").utf8ByteSize))
  (Codec.serialize value { maxBytes := size, maxStringBytes := size }).mapError fun error => reprStr error.kind

def navigationProvider : Compiler.Capability.Provider navigationEffects .browser where
  encode := encodeNavigation
  success operation text := match operation with
    | .current | .changes => decodeJson locationCodec text
    | .navigate .. | .committed _ => decodeJson Codec.unit text
  failure _ text := decodeJson Codec.string text

end Web.Route
