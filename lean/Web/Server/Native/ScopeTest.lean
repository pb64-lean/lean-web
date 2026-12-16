import Server.Native.Server

open Std Async Web.Server.Native

private def check (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw <| IO.userError message

private def concurrentRelease : IO Unit := do
  let scope ← Scope.new (← CancellationContext.new)
  let started ← IO.Promise.new
  let finish ← IO.Promise.new
  let released ← IO.mkRef 0
  let release ← scope.acquire do
    started.resolve ()
    (await finish : Async Unit).block
    released.modify (· + 1)
  let worker ← IO.asTask release (prio := .dedicated)
  (await started : Async Unit).block
  scope.close .shutdown
  let joined ← scope.wait.asTask
  try
    IO.sleep 20
    check (!(← IO.hasFinished joined)) "scope finished during an explicit release"
  finally finish.resolve ()
  IO.ofExcept joined.get
  IO.ofExcept worker.get
  release
  check ((← released.get) == 1) "scope shutdown repeated an explicit release"

private def connectionCycles : Async Unit := do
  let waiting ← IO.Promise.new
  let handler : Handler := fun scope _ request => do
    if request.rawTarget == "/wait" then
      waiting.resolve (some scope)
      await (← scope.context.done)
    return .ok (.full { status := 204 })
  let server ← serve (.v4 ⟨.ofParts 127 0 0 1, 0⟩) handler { security := ⟨"http://127.0.0.1", true⟩ }
  try
    for _ in [:128] do
      let client ← TCP.Socket.Client.mk
      client.connect server.address
      client.send "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n".toUTF8
      let mut received := false
      while (← client.recv? 4096).isSome do received := true
      check received "connection closed without an HTTP response"
    for _ in [:1000] do
      if (← server.activeConnections) == 0 then break
      sleep 1
    check ((← server.activeConnections) == 0) "server retained retired connections"
    let children ← server.context.state.atomically do
      return ((← get).tokens.get? server.context.id).map (·.2.size)
    check (children == some 0) "server retained retired connection IDs"
    let client ← TCP.Socket.Client.mk
    client.connect server.address
    client.send "GET /wait HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".toUTF8
    let some scope ← await waiting | throw <| IO.userError "missing request scope"
    server.context.cancel .deadline
    server.wait
    check ((← scope.context.getCancellationReason) == some .deadline) "server cancellation reason changed"
    check ((← server.activeConnections) == 0) "connection remained registered at shutdown"
  finally server.stopAndWait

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
  let earlier ← scope.acquire (add 7)
  let _ ← scope.acquire (do earlier; add 8)
  release
  release
  scope.close .timeout
  scope.close .failed
  let _ ← scope.acquire (add 6)
  check ((← events.get) == [2, 7, 8, 4, 5, 3, 1, 6]) "resources must release once in reverse acquisition order"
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
  concurrentRelease
  connectionCycles.block
