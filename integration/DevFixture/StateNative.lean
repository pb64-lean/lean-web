import DevFixture.State

open Web.Integration.DevStateFixture

def main : IO Unit := do
  let text := encodeOld 4
  unless (migrateState 5 1 text).size == 1 do throw (IO.userError "compatible migration failed")
  unless (migrateState 3 1 text).isEmpty do throw (IO.userError "incompatible dependent state was accepted")
  let current := encodeDraft 4 "saved"
  unless (decodeState 5 current).size == 1 do throw (IO.userError "compatible state failed")
  unless (decodeState 3 current).isEmpty do throw (IO.userError "dependent decoder exceeded its bound")
  match (decodeState 5 (encodeDraft 4 "")).toList with
  | [emptyTitle] => unless !invariant emptyTitle do throw (IO.userError "application invariant was ignored")
  | _ => throw (IO.userError "dependent value failed before application validation")
  unless (decodeState 5 "{}").isEmpty do throw (IO.userError "invalid schema was accepted")
  let updated := update (initial 5) (add 100)
  unless stateCount updated.state == 5 && invariant updated.state do throw (IO.userError "bounded transition failed")
