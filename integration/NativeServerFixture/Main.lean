import NativeServerFixture.Program

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [directory] => Web.Integration.NativeServerFixture.run directory
  | _ => throw <| IO.userError "expected an explicit public directory"
