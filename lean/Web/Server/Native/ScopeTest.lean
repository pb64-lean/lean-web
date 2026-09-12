import Server.Native.Scope

open Std Async Web.Server.Native

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw <| IO.userError message

def main : IO Unit := do
  let parent ← CancellationContext.new
  let events ← IO.mkRef ([] : List Nat)
  let errors ← IO.mkRef 0
  let scope ← Scope.new parent (fun failures => errors.modify (· + failures.size))
  let add := fun value => events.modify (· ++ [value])
  let _ ← scope.acquire (add 1)
  let release ← scope.acquire (add 2)
  let _ ← scope.acquire (do add 3; throw <| IO.userError "cleanup failure")
  let _ ← scope.acquire (do add 4; let _ ← scope.acquire (add 5); pure ())
  release
  release
  scope.close .timeout
  scope.close .failed
  let _ ← scope.acquire (add 6)
  check ((← events.get) == [2, 4, 5, 3, 1, 6]) "resources must release once in reverse acquisition order"
  check ((← errors.get) == 1) "throwing cleanup must be reported after draining"
  check ((← scope.reason) == some .timeout) "first close reason must remain stable"
  check (← scope.context.isCancelled) "close must cancel cooperative tasks"
  let second ← Scope.new parent
  let count ← Mutex.new 0
  let _ ← second.acquire (count.atomically (modify (· + 1)))
  let first ← IO.asTask (second.close .shutdown)
  let last ← IO.asTask (second.close .cancelled)
  IO.ofExcept first.get
  IO.ofExcept last.get
  check ((← count.atomically get) == 1) "concurrent closes must release each resource once"
  let third ← Scope.new parent
  let released ← IO.mkRef false
  let _ ← third.acquire (released.set true)
  let watcher ← (third.watch).asTask
  parent.cancel .shutdown
  IO.ofExcept watcher.get
  check (← released.get) "parent cancellation must drain a watched request scope"
