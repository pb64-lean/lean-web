import LeanWasm.Computation

namespace Web.WasmComputationFixture

def work : LeanWasm.Computation Bool Nat := {
  name := "fixture.compute"
  inputCodec := .json Bool
  outputCodec := .json Nat
}

private partial def spin (n : UInt64) : UInt64 := spin (n + 1)

def runWork (long : Bool) : IO Nat :=
  pure (if long then (spin 0).toNat else 42)

end Web.WasmComputationFixture
