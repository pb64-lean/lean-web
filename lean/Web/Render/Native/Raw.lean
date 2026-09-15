import Render.Types

namespace Web.Render.Native

private structure Attribute where
  uri : String
  name : String
  value : String

private inductive Node where
  | text (value : String)
  | element (uri name : String) (attributes : Array Attribute) (children : Array Node)

@[extern "lean_web_parse_html_fragment"]
private opaque parse (host input : @& String) (maxDepth maxNodes : USize) : Except String (Array Node)

structure FragmentLimits where
  maxBytes : Nat := 1048576
  maxDepth : Nat := 128
  maxNodes : Nat := 65536

private def decodeNamespace (value : String) : Html.Namespace :=
  if value == "http://www.w3.org/1999/xhtml" then .html
  else if value == "http://www.w3.org/2000/svg" then .svg
  else if value == "http://www.w3.org/1998/Math/MathML" then .mathml
  else .custom value

private def Node.html (fuel : Nat) (node : Node) : Except String (Html Empty) := do
  let fuel + 1 := fuel | throw "HTML fragment depth exceeded"
  match node with
  | .text value => return .text value
  | .element space name attributes children =>
    let attributes := attributes.toList.map fun attr =>
      Html.Attribute.text ⟨if attr.uri.isEmpty then none else some attr.uri, attr.name⟩ (some attr.value)
    return .element ⟨decodeNamespace space, name⟩ attributes [] [] (← children.toList.mapM (Node.html fuel))

/-- Parses HTML content using the browser fragment algorithm. Comments are omitted. -/
def parseFragment (host : Html.ElementName) (input : String) (limits : FragmentLimits := {}) :
    Except String (Html Empty) := do
  unless Html.Raw.validHost host do throw "Unsupported HTML fragment context"
  unless limits.maxDepth > 0 && limits.maxDepth ≤ 1024 && limits.maxNodes > 0 &&
      limits.maxNodes ≤ 1048576 && input.utf8ByteSize ≤ limits.maxBytes do
    throw "HTML fragment limit exceeded"
  let nodes ← parse host.localName input limits.maxDepth.toUSize limits.maxNodes.toUSize
  return .fragment (← nodes.toList.mapM (Node.html limits.maxDepth))

structure RawOptions where
  limits : FragmentLimits := {}
  sanitize : String → String → Except String String :=
    fun _ _ => .error "A server HTML sanitizer is not configured"

def options (base : Render.Options := {}) (raw : RawOptions := {}) : Render.Options :=
  { base with rawHtml := fun boundary => do
    let input ← match boundary.source with
      | .deliberatelyTrusted markup => pure markup
      | .sanitize name input => raw.sanitize name input
    parseFragment boundary.host input raw.limits }

end Web.Render.Native
