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
