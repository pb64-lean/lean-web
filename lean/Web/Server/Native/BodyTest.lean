import Server.Native.Body

open Std Async Web.Server.Native

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw <| IO.userError message

private def exercise (cancellation : Option CancellationReason) (expected : CloseReason)
    (operation : String) : IO Unit := do
  let parent ← CancellationContext.new
  let scope ← Scope.new parent
  let released ← IO.mkRef 0
  let full ← (Http.Body.Full.ofByteArray ByteArray.empty).block
  let raw : Http.Body.Any := { Http.Body.Any.ofBody full with
    close := released.modify (· + 1)
    recv := if operation == "error" then throw <| IO.userError "body failure" else full.recv }
  let owned ← (ScopedBody.own scope raw).block
  let body ← (ScopedBody.new scope owned 1024).block
  if let some reason := cancellation then parent.cancel reason
  match operation with
  | "close" => body.close.block
  | "recv" => discard <| body.recv.block
  | "tryRecv" => discard <| body.tryRecv.block
  | "selector" => discard <| (Selectable.one #[.case body.recvSelector pure]).block
  | "error" =>
    let failed ← try discard <| body.recv.block; pure false catch _ => pure true
    check failed "body error must remain observable"
  | _ => throw <| IO.userError "invalid body test operation"
  check ((← scope.reason) == some expected) (operation ++ " must preserve the cancellation reason")
  scope.watch.block
  body.close.block
  check ((← released.get) == 1) "body ownership must release exactly once"
  check ((← scope.reason) == some expected) "later cleanup must preserve the first close reason"

def main : IO Unit := do
  for operation in ["close", "recv", "tryRecv", "selector", "error"] do
    for (reason, expected) in [
        (CancellationReason.custom "peer-disconnected", CloseReason.disconnected),
        (.shutdown, .shutdown), (.deadline, .timeout), (.cancel, .cancelled)] do
      exercise (some reason) expected operation
    exercise none (if operation == "error" then .failed else .completed) operation
