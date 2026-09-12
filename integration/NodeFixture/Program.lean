import FullStackFixture.Program
import Server.Task

namespace Web.Integration.NodeFixture

open Server FullStackFixture

inductive Operation where
  | save (subject key : String) (value : Nat)

def effects : EffectSig where
  Operation := Operation
  Result _ := Nat
  Error _ := String

def operationSubject : Operation → String
  | .save subject _ _ => subject
def operationKey : Operation → String
  | .save _ key _ => key
def operationValue : Operation → Nat
  | .save _ _ value => value

def saveTask (authority : Authority) (input : FullStackFixture.Input) (request : Request) :
    Task effects (Except (Nat × String) Nat) := do
  if input.val == 999 then return .error (422, "declared-rejection")
  let subject := (authority.session.map (·.subject)).getD ""
  let key := ((request.headers.single "idempotency-key").toOption.join).getD ""
  return (← Task.perform (effects := effects) (.save subject key input.val)).mapError fun message => (422, message)

def saveEndpoint := FullStackFixture.endpoint

def renderPage (request : Request) (entry : String) (css : Array String) : Except Failure Response := do
  let some count := FullStackFixture.pageCount request.target.print | return { status := 404, body := "Not found".toUTF8 }
  unless request.method == "GET" || request.method == "HEAD" do throw .method
  let body ← (FullStackFixture.renderBody count).mapError fun _ => Failure.internal
  let styles := String.join (css.toList.map fun path =>
    "<link rel=\"stylesheet\" href=\"/" ++ Render.escapeAttribute path ++ "\">")
  let html := "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Node full stack</title>" ++
    styles ++ "<script type=\"module\" src=\"/" ++ Render.escapeAttribute entry ++ "\"></script></head><body>" ++ body ++ "</body></html>"
  return { headers := [("content-type", "text/html; charset=utf-8")], body := html.toUTF8 }

def repeatedTask (count : Nat) : Task effects (Except Failure Response) := do
  for _ in [:count] do
    let _ ← Task.perform (effects := effects) (.save "task" "repeat" 1)
  return .ok { body := "completed".toUTF8 }

end Web.Integration.NodeFixture
