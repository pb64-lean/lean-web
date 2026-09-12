import Web

namespace Downstream

def renderCount (count : Nat) : String :=
  let view : Web.Html Unit := .fragment [.text "count:", .text (if count == 0 then "zero" else "positive")]
  view.interpret.textContent

end Downstream
