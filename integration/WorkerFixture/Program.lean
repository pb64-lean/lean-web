import Worker.Worker

namespace Web.Integration.WorkerFixture

def procedure : Worker.Procedure (Nat × String) (Nat × String) String := {
  name := "calculate", request := ⟨"input", 1, Codec.pair Codec.nat Codec.string⟩
  response := ⟨"output", 1, Codec.pair Codec.nat Codec.string⟩, error := ⟨"error", 1, Codec.string⟩ }

def compute (input : Nat × String) : Except String (Nat × String) :=
  if input.2 == "reject" then .error "declared" else .ok (input.1 + 1, input.2)

def spin : Nat → Nat → Nat
  | 0, result => result
  | fuel + 1, result => spin fuel (result + 1)

def services : Array Worker.Service := #[procedure.serve compute,
  ({ procedure with name := "slow" }).serve (fun (fuel, text) => .ok (spin fuel 0, text)),
  ({ procedure with name := "crash" }).serve compute]

def display : Except (Worker.Failure String) (Nat × String) → String
  | .ok (number, text) => s!"{number}:{text}"
  | .error (.application error) => "application:" ++ error
  | .error (.transport error) => "transport:" ++ Worker.workerFailureKind error
  | .error (.configuration _) => "configuration"
  | .error (.encode _) => "encode"
  | .error (.decode _) => "decode"

def task (name : String) (number : Nat) (text : String) (move : Bool := false) (timeout : Nat := 30000) :
    Task Worker.effects String := do
  return display (← Worker.call { procedure with name, timeoutMs := timeout, transfer := if move then .move else .copy } (number, text))

def referenceValues : List String :=
  [(0, ""), (9007199254740993123456789, "A🦀é"), (3, "reject")].map fun input =>
    ((task "calculate" input.1 input.2).run 1 fun (operation : Worker.Operation) =>
      Worker.dispatch services.toList operation.name operation.body).getD "incomplete"

end Web.Integration.WorkerFixture
