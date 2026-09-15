import Wasm.Browser
import Core.Plan
import Html.Security

namespace Web.Wasm.Resources

structure ObjectUrl where
  token : String
  deriving BEq, DecidableEq, Repr

def ObjectUrl.codec : LeanWasm.Application.Codec ObjectUrl :=
  (LeanWasm.Application.Codec.json String).map
    (fun token => if Html.isResourceUrl token then .ok ⟨token⟩ else .error "Invalid browser resource URL")
    ObjectUrl.token

def ObjectUrl.attribute (url : ObjectUrl) (name : String) : Html.Attribute :=
  .text ⟨none, name⟩ (some url.token)

def ObjectUrl.src (url : ObjectUrl) : Html.Attribute := url.attribute "src"

def ObjectUrl.href (url : ObjectUrl) : Html.Attribute := url.attribute "href"

def ObjectUrl.download (url : ObjectUrl) (filename : String) : List Html.Attribute :=
  [url.href, .text ⟨none, "download"⟩ (some filename)]

private def requestCodec : LeanWasm.Application.Codec ((String × String) × ByteArray) :=
  .pair (.pair (.json String) (.json String)) (.bytes (8 * 1024 * 1024))

def create (contents : ByteArray) (mimeType : String := "application/octet-stream") :
    Task Browser.effects (Except LeanWasm.Browser.HostError ObjectUrl) :=
  Browser.Extension.call {
    name := "web.resources", input := requestCodec, output := ObjectUrl.codec
  } (("create", mimeType), contents)

def release (url : ObjectUrl) : Task Browser.effects (Except LeanWasm.Browser.HostError Unit) :=
  Browser.Extension.call {
    name := "web.resources", input := requestCodec, output := .unit
  } (("release", url.token), ByteArray.empty)

/-- Resources acquired by this task remain live until explicitly released or the component unmounts. -/
def acquire (task : Task Browser.effects (Except LeanWasm.Browser.HostError Result))
    (success : Result → Msg) (failure : LeanWasm.Browser.HostError → Msg)
    (cancelled : Option Msg := none) : TaskStart Browser.effects Msg :=
  .ofTask task success failure cancelled (resources := .component)

end Web.Wasm.Resources
