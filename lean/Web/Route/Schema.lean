import Route.Model

namespace Web.Route

structure SchemaCase where
  pieces : List Piece
  query : List QueryField
  allowExtraQuery : Bool
  priority : Nat
  deriving BEq, Repr

structure Schema where
  cases : List SchemaCase
  limits : Limits
  deriving BEq, Repr

def Router.schema (router : Router α) : Schema := {
  cases := router.cases.map fun entry => {
    pieces := entry.pieces, query := entry.fields,
    allowExtraQuery := entry.extensions != 0, priority := entry.priority
  }
  limits := router.limits
}

private def SchemaCase.acceptsQuery (entry : SchemaCase) (query : QueryEntries) : Bool := Id.run do
  unless entry.allowExtraQuery do
    if query.any (fun (name, _) => !entry.query.any (·.name == name)) then return false
  for field in entry.query do
    let values := query.filterMap fun (name, value) => if name == field.name then some value else none
    let countValid := match field.multiplicity with
      | .required => values.length == 1
      | .optional => values.length ≤ 1
      | .many => true
    unless countValid && values.all field.domain.accepts do return false
  return true

def Schema.accepts (schema : Schema) (input : String) : Bool :=
  match Target.parse input schema.limits with
  | .error _ => false
  | .ok target =>
    let selected := schema.cases.foldl (init := none) fun selected entry =>
      if matchesPath entry.pieces target.segments then
        match selected with
        | none => some entry
        | some previous => if entry.priority > previous.priority then some entry else selected
      else selected
    selected.any (·.acceptsQuery target.query)

end Web.Route
