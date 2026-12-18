import Std.Async.Select

namespace Web.Server.Native

open Std Async

private def guardSelector (onError : IO Unit) (action : Async α) : Async α := do
  try action catch error =>
    onError
    throw error

def mapSelector (source : Selector α) (transform : α → Async β)
    (onError : IO Unit := pure ()) : Selector β where
  tryFn := guardSelector onError do
    match ← source.tryFn with
    | none => return none
    | some value => return some (← transform value)
  registerFn waiter := do
    let promise ← IO.Promise.new
    guardSelector onError (source.registerFn (waiter.withPromise promise))
    discard <| IO.bindTask (t := promise.result?) fun result => do
      let action : Async Unit := do
        match result with
        | none => pure ()
        | some outcome =>
          try
            let value ← guardSelector onError do transform (← IO.ofExcept outcome)
            waiter.promise.resolve (.ok value)
          catch error => waiter.promise.resolve (.error error)
      action.toBaseIO
  unregisterFn := guardSelector onError source.unregisterFn

def taskSelector (task : Task (Except IO.Error α)) : Selector α where
  tryFn := do
    if ← IO.hasFinished task then return some (← IO.ofExcept task.get)
    return none
  registerFn waiter := do
    BaseIO.chainTask task fun result =>
      waiter.race (pure ()) (fun promise => promise.resolve result)
  unregisterFn := pure ()

end Web.Server.Native
