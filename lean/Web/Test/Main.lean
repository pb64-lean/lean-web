import Web

def main : IO Unit := do
  let owners := Web.Runtime.Ownership.init 3
  unless owners.isLive (Web.Runtime.Ownership.root 3) do
    throw (IO.userError "Public runtime initialization failed")
  let html : Web.Html Nat := .text "Lean Web"
  unless (Web.IR.lower html).interpret.textContent == "Lean Web" do
    throw (IO.userError "Public rendering model did not preserve text")
