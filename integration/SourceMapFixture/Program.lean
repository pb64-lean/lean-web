namespace Web.Integration.SourceMapFixture

def selectValue (value : Option Nat) : Nat :=
  match value with
  | none => 0
  | some value => value

def panicDefault (failed : Bool) : Nat :=
  if failed then panic! "mapped panic" else 7

end Web.Integration.SourceMapFixture
