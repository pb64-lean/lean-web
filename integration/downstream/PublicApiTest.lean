import Web

def main : IO Unit := do
  let task : Web.Task Web.EffectSig.empty Nat := do
    let value ← pure 20
    pure (value + 22)
  let result := task.run 0 (fun operation => Empty.elim operation)
  unless result == some 42 do
    throw (IO.userError "Downstream task execution failed")
  let html : Web.Html Unit := .keyed "items" [("a", .text "first"), ("b", .text "second")]
  unless html.validate.isEmpty && (Web.IR.lower html).interpret.textContent == "firstsecond" do
    throw (IO.userError "Downstream rendering model failed")
  unless Web.Browser.exports.any (fun entry => entry.name == ``Web.Browser.browserViewFormat) do
    throw (IO.userError "Public browser exports omit their format version")
  let schema : Web.Codec.Schema Int := ⟨"downstream-count", 1, Web.Codec.int⟩
  let encoded ← match schema.encode (-(10^100)) with
    | .ok text => pure text
    | .error _ => throw (IO.userError "Downstream schema encoding failed")
  unless (schema.decode encoded).toOption == some (-(10^100)) do
    throw (IO.userError "Downstream schema round trip failed")
  let pattern := Web.Route.Pattern.route "item"
    (Web.Route.Path.prefix "items" (.capture .nat)) Web.Route.Query.empty
  let router ← match Web.Route.Router.compile pattern with
    | .ok router => pure router
    | .error _ => throw (IO.userError "Downstream route compilation failed")
  unless (router.build (42, ())).toOption == some "/items/42" do
    throw (IO.userError "Downstream typed route failed")
