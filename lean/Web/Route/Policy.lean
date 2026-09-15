import Route.Schema

namespace Web.Route

inductive PolicySegment where
  | literal (value : String)
  | parameter
  deriving BEq, Repr

structure PolicyPattern where
  segments : Array PolicySegment
  allowRemainder : Bool := false
  deriving BEq, Repr

inductive Policy where
  | any
  | patterns (values : Array PolicyPattern)
  | schema (value : Web.Route.Schema)
  deriving BEq, Repr

private def pathSegments (target : String) : Option (Array String) :=
  let path := (target.splitOn "?").head?.getD ""
  if !path.startsWith "/" then none
  else if path == "/" then some #[]
  else
    let segments := (String.ofList (path.toList.drop 1)).splitOn "/"
    match segments.mapM Web.Route.decodeComponent with
    | .error _ => none
    | .ok segments =>
      if segments.any (fun value => value.isEmpty || !Web.Route.validSegment value) then none
      else some segments.toArray

def PolicyPattern.matches (pattern : PolicyPattern) (target : String) : Bool :=
  match pathSegments target with
  | none => false
  | some actual =>
      (pattern.allowRemainder || actual.size == pattern.segments.size) &&
      pattern.segments.size ≤ actual.size &&
      (pattern.segments.zip actual |>.all fun (expected, received) => match expected with
        | .literal value => value == received
        | .parameter => !received.isEmpty)

def Policy.accepts (policy : Policy) (target : String) : Bool :=
  match policy with
  | .any => true
  | .patterns values => values.any (·.matches target)
  | .schema value => value.accepts target

private def PolicySegment.valid : PolicySegment → Bool
  | .parameter => true
  | .literal value =>
      !value.isEmpty && Web.Route.validSegment value

def Policy.validate : Policy → Except String Unit
  | .any => pure ()
  | .schema _ => pure ()
  | .patterns values => do
      for pattern in values do
        unless pattern.segments.all PolicySegment.valid do
          throw "Route pattern literals must be nonempty path segments"

end Web.Route
