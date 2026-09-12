import Render.Model
import Render.Paths

namespace Web.Render

def Identity.hydrationSchema (identity : Identity) : Codec.Value := .object [
  ("build", .string identity.build), ("template", .string identity.template),
  ("schema", .number (toString identity.schema)), ("runtimeAbi", .number (toString identity.runtimeAbi)),
  ("protocol", .number (toString identity.protocol)), ("viewFormat", .number (toString identity.viewFormat))]

def rootAttributes (identity : Identity) : String :=
  String.join (([("id", identity.root), ("data-web-root", identity.root), ("data-web-build", identity.build),
    ("data-web-abi", toString identity.runtimeAbi), ("data-web-protocol", toString identity.protocol),
    ("data-web-schema", toString identity.schema), ("data-web-template", identity.template),
    ("data-web-view", toString identity.viewFormat)] : List (String × String)).map fun (key, value) =>
      " " ++ key ++ "=\"" ++ escapeAttribute value ++ "\"")

def root (identity : Identity) (view : Html Msg) (options : Options := {}) : Except Diagnostic String := do
  if identity.root.isEmpty || identity.build.isEmpty || identity.template.isEmpty ||
      identity.root.toList.any (fun character => character.toNat ≤ 32) ||
      [identity.build, identity.template].any (fun value => value.toList.contains (Char.ofNat 0)) then
    throw ⟨"root-identity", [], none⟩
  let content ← html view options
  return "<div" ++ rootAttributes identity ++ ">" ++ content ++ "</div>"

def inlineEnvelope (initial : Codec Initial) (snapshot : Codec Snapshot)
    (value : Envelope Initial Snapshot) (limits : Codec.Limits := {}) : Except Codec.Error String := do
  let text ← value.encode initial snapshot limits true
  return "<script type=\"application/json\" data-web-envelope=\"" ++ escapeAttribute value.identity.root ++ "\">" ++ text ++ "</script>"

end Web.Render
