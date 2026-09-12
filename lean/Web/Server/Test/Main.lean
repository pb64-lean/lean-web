import Server.Test.Cases

def main : IO Unit := do
  for (name, success) in Web.Server.Test.cases do
    unless success do throw (IO.userError name)
