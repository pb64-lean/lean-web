import Std.Async.Select

namespace Web.Server.Native

open Std Async

def mapSelector (source : Selector α) (transform : α → Async β) : Selector β where
  tryFn := do
    match ← source.tryFn with
    | none => return none
    | some value => return some (← transform value)
  registerFn waiter := do
    let promise ← IO.Promise.new
    source.registerFn (waiter.withPromise promise)
    discard <| IO.bindTask (t := promise.result?) fun result => do
      let action : Async Unit := do
        match result with
        | none => pure ()
        | some (.error error) => waiter.promise.resolve (.error error)
        | some (.ok value) =>
          try waiter.promise.resolve (.ok (← transform value))
          catch error => waiter.promise.resolve (.error error)
      action.toBaseIO
  unregisterFn := source.unregisterFn

def taskSelector (task : Task (Except IO.Error α)) : Selector α where
  tryFn := do
    if ← IO.hasFinished task then return some (← IO.ofExcept task.get)
    return none
  registerFn waiter := do
    BaseIO.chainTask task fun result =>
      waiter.race (pure ()) (fun promise => promise.resolve result)
  unregisterFn := pure ()

end Web.Server.Native
