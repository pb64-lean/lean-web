import Worker.Worker

namespace Web.Worker.Test

def procedure : Procedure (Nat × String) (Nat × String) String := {
  name := "calculate", request := ⟨"input", 1, Codec.pair Codec.nat Codec.string⟩
  response := ⟨"output", 1, Codec.pair Codec.nat Codec.string⟩, error := ⟨"error", 1, Codec.string⟩ }

def service : Service := procedure.serve fun (value, text) =>
  if text == "reject" then .error "declared" else .ok (value + 1, text)

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

def run : IO Unit := do
  for input in [(0, ""), (9007199254740993123456789, "A🦀é\x00"), (1, "reject")] do
    let operation ← IO.ofExcept (procedure.prepare input |>.mapError reprStr)
    let result ← IO.ofExcept (service.run operation.body |>.mapError reprStr)
    match procedure.decode result with
    | .ok output => ensure (input.2 != "reject" && output == (input.1 + 1, input.2)) "worker result differs"
    | .error (.application error) => ensure (input.2 == "reject" && error == "declared") "worker application error differs"
    | .error _ => throw (IO.userError "worker roundtrip failed")
  ensure ((procedure.prepare (1, "hello") |>.isOk)) "valid worker request rejected"
  ensure (!(({ procedure with timeoutMs := 0 }).prepare (1, "hello") |>.isOk)) "invalid timeout accepted"
  ensure (!(({ procedure with requestLimits.maxBytes := 10 }).prepare (1, "hello") |>.isOk)) "oversized request accepted"
  ensure (!(service.run "{}".toUTF8).isOk) "missing schema accepted"
  ensure (!(service.run (ByteArray.mk #[255])).isOk) "invalid UTF8 accepted"
  ensure (!(dispatch [service, service] "calculate" ByteArray.empty).isOk) "duplicate service accepted"
  let id : Correlation := ⟨"worker1", "root", 2, "operation", 3, 4⟩
  let session : Session := ⟨"worker1", [id]⟩
  ensure (session.accepts ⟨1, id⟩) "matching worker reply rejected"
  for changed in [{ id with session := "worker0" }, { id with ownerGeneration := 1 },
      { id with ownerSession := "other" }, { id with operation := "other" },
      { id with revision := 2 }, { id with request := 3 }] do
    ensure (!(session.accepts ⟨1, changed⟩)) "obsolete worker reply accepted"
  ensure (!(session.accepts ⟨2, id⟩)) "wrong protocol accepted"
  ensure (!((session.cancel id).accepts ⟨1, id⟩)) "cancelled worker reply accepted"
  ensure (!((session.restart "worker2").accepts ⟨1, id⟩)) "restarted worker accepted old reply"

end Web.Worker.Test

def main : IO Unit := Web.Worker.Test.run
