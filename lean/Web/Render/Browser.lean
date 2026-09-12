import Render.Envelope

namespace Web.Render

def envelopeDecoded (value : Except Codec.Error (Envelope Initial Snapshot)) : Array (Envelope Initial Snapshot) :=
  match value with | .ok value => #[value] | .error _ => #[]
def envelopeMode (value : Envelope Initial Snapshot) : String :=
  match value.payload with | .initialize _ => "initialize" | .restore _ _ => "restore"
def envelopeInitial (value : Envelope Initial Snapshot) : Initial :=
  match value.payload with | .initialize initial | .restore initial _ => initial
def envelopeSnapshots (value : Envelope Initial Snapshot) : Array Snapshot :=
  match value.payload with | .initialize _ => #[] | .restore _ snapshot => #[snapshot]
def envelopePaths (value : Envelope Initial Snapshot) : Array (Array String) := value.paths.toArray.map List.toArray
def envelopeBuild (value : Envelope Initial Snapshot) : String := value.identity.build
def envelopeAbi (value : Envelope Initial Snapshot) : Nat := value.identity.runtimeAbi
def envelopeProtocol (value : Envelope Initial Snapshot) : Nat := value.identity.protocol
def envelopeSchema (value : Envelope Initial Snapshot) : Nat := value.identity.schema
def envelopeRoot (value : Envelope Initial Snapshot) : String := value.identity.root
def envelopeTemplate (value : Envelope Initial Snapshot) : String := value.identity.template
def envelopeView (value : Envelope Initial Snapshot) : Nat := value.identity.viewFormat
def restoredStates (value : Except Error State) : Array State :=
  match value with | .ok value => #[value] | .error _ => #[]

end Web.Render
