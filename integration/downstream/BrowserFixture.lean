import Web

open scoped Web.Syntax

namespace Downstream

def renderCount (count : Nat) : String :=
  let view : Web.Html Unit := html! span [] {
    "count:", {Web.Html.text (if count == 0 then "zero" else "positive")}
  }
  view.interpret.textContent

def wireCount (count : Int) : String :=
  let schema : Web.Codec.Schema Int := ⟨"downstream-count", 1, Web.Codec.int⟩
  match schema.encode count with
  | .ok text => match schema.decode text with
    | .ok actual => toString actual
    | .error _ => "decode failed"
  | .error _ => "encode failed"

end Downstream
