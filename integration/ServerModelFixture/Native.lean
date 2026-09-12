import Server.Test.Cases
import ServerModelFixture.NetCases
import Lean.Data.Json

def main (arguments : List String) : IO Unit := do
  let [output] := arguments | throw (IO.userError "Expected an output path")
  IO.FS.writeFile output (Lean.Json.mkObj [
    ("server", Lean.toJson Web.Server.Test.values),
    ("ipv4", Lean.toJson Web.Integration.ServerModelFixture.ipv4Values),
    ("ipv6", Lean.toJson Web.Integration.ServerModelFixture.ipv6Values),
    ("constructed", Lean.toJson Web.Integration.ServerModelFixture.constructedValues)]).compress
