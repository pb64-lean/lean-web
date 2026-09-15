import Render.Types
import Codec.Model

namespace Web.Render

private def identityCodec : Codec Identity where
  encode value := .object [
    ("build", .string value.build), ("abi", Codec.natString.encode value.runtimeAbi),
    ("protocol", Codec.natString.encode value.protocol), ("schema", Codec.natString.encode value.schema),
    ("root", .string value.root), ("template", .string value.template),
    ("view", Codec.natString.encode value.viewFormat)]
  decode value := do
    let fields ← Codec.objectFields ["build", "abi", "protocol", "schema", "root", "template", "view"] value
    return {
      build := ← Codec.requiredField "build" Codec.string fields
      runtimeAbi := ← Codec.requiredField "abi" Codec.natString fields
      protocol := ← Codec.requiredField "protocol" Codec.natString fields
      schema := ← Codec.requiredField "schema" Codec.natString fields
      root := ← Codec.requiredField "root" Codec.string fields
      template := ← Codec.requiredField "template" Codec.string fields
      viewFormat := ← Codec.requiredField "view" Codec.natString fields }

def Envelope.validateIdentity (expected : Identity) (value : Envelope Initial Snapshot) :
    Except Codec.Error (Envelope Initial Snapshot) :=
  if value.identity == expected then .ok value else .error { kind := .schemaMismatch }

def Envelope.codec (initial : Codec Initial) (snapshot : Codec Snapshot) : Codec (Envelope Initial Snapshot) where
  encode value :=
    let (mode, input, restored) := match value.payload with
      | .initialize input => ("initialize", input, none)
      | .restore input restored => ("restore", input, some restored)
    .object ([("identity", identityCodec.encode value.identity), ("mode", .string mode),
      ("initial", initial.encode input), ("snapshot", (Codec.option snapshot).encode restored),
      ("paths", (Codec.list (Codec.list Codec.string)).encode value.paths)] ++
      (value.bindings.toList.map fun bindings => ("bindings", bindings)))
  decode value := do
    let fields ← Codec.objectFields ["identity", "mode", "initial", "snapshot", "paths", "bindings"] value
    let identity ← Codec.requiredField "identity" identityCodec fields
    let mode ← Codec.requiredField "mode" Codec.string fields
    let input ← Codec.requiredField "initial" initial fields
    let restored ← Codec.requiredField "snapshot" (Codec.option snapshot) fields
    let paths ← Codec.requiredField "paths" (Codec.list (Codec.list Codec.string)) fields
    let payload ← match mode, restored with
      | "initialize", none => pure (.initialize input)
      | "restore", some state => pure (.restore input state)
      | _, _ => throw { kind := .invalidValue "Initialization mode and snapshot disagree" }
    return ⟨identity, payload, paths, (fields.find? (·.1 == "bindings")).map Prod.snd⟩

def Envelope.encode (initial : Codec Initial) (snapshot : Codec Snapshot)
    (value : Envelope Initial Snapshot) (limits : Codec.Limits := {}) (scriptSafe : Bool := true) :
    Except Codec.Error String := Codec.encodeText (codec initial snapshot) value limits scriptSafe

def Envelope.decode (expected : Identity) (initial : Codec Initial) (snapshot : Codec Snapshot)
    (text : String) (limits : Codec.Limits := {}) : Except Codec.Error (Envelope Initial Snapshot) := do
  let value ← Codec.decodeText (codec initial snapshot) text limits
  validateIdentity expected value

end Web.Render
