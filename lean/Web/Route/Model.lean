import Route.Encoding

namespace Web.Route

inductive Domain where
  | text
  | nat
  | bool
  deriving BEq, DecidableEq, Repr

private def natural (value : String) : Option Nat :=
  if value.isEmpty || (value.startsWith "0" && value != "0") ||
      !value.toList.all (fun char => '0' ≤ char && char ≤ '9') then none
  else value.toNat?

def Domain.accepts : Domain → String → Bool
  | .text, _ => true
  | .nat, value => (natural value).isSome
  | .bool, value => value == "true" || value == "false"

def Domain.overlaps (left right : Domain) : Bool :=
  left == .text || right == .text || left == right

structure Scalar (α : Type) where
  private mk ::
  domain : Domain
  decode : String → Except Error α
  encode : α → String

def Scalar.text : Scalar String := ⟨.text, .ok, id⟩

def Scalar.nat : Scalar Nat := ⟨.nat,
  fun value => match natural value with | some result => .ok result | none => .error (.invalidValue value), toString⟩

def Scalar.bool : Scalar Bool := ⟨.bool,
  fun value => if value == "true" then .ok true else if value == "false" then .ok false
    else .error (.invalidValue value), fun value => if value then "true" else "false"⟩

inductive Piece where
  | literal (value : String)
  | capture (domain : Domain)
  deriving BEq, DecidableEq, Repr

def Piece.accepts : Piece → String → Bool
  | .literal expected, value => expected == value
  | .capture domain, value => domain.accepts value

def Piece.overlaps : Piece → Piece → Bool
  | .literal left, right => right.accepts left
  | left, .literal right => left.accepts right
  | .capture left, .capture right => left.overlaps right

def matchesPath : List Piece → List String → Bool
  | [], [] => true
  | part :: parts, segment :: segments => part.accepts segment && matchesPath parts segments
  | _, _ => false

def overlaps : List Piece → List Piece → Bool
  | [], [] => true
  | left :: lefts, right :: rights => left.overlaps right && overlaps lefts rights
  | _, _ => false

structure Path (α : Type) where
  private mk ::
  pieces : List Piece
  decode : List String → Except Error α
  encode : α → List String

def Path.literal (value : String) : Path Unit := ⟨[.literal value], fun _ => .ok (), fun _ => [value]⟩

def Path.root : Path Unit := .literal ""

def Path.capture (scalar : Scalar α) : Path α := ⟨[.capture scalar.domain],
  fun values => match values with
    | [value] => scalar.decode value
    | _ => .error .invalidTarget,
  fun value => [scalar.encode value]⟩

def Path.pair (left : Path α) (right : Path β) : Path (α × β) :=
  ⟨left.pieces ++ right.pieces,
    fun values => return (← left.decode (values.take left.pieces.length), ← right.decode (values.drop left.pieces.length)),
    fun value => left.encode value.1 ++ right.encode value.2⟩

def Path.prefix (value : String) (path : Path α) : Path α :=
  ⟨.literal value :: path.pieces, fun values => path.decode (values.drop 1),
    fun input => value :: path.encode input⟩

def Path.trailingSlash (path : Path α) : Path α :=
  ⟨path.pieces ++ [.literal ""], fun values => path.decode (values.take path.pieces.length),
    fun input => path.encode input ++ [""]⟩

inductive QueryMultiplicity where
  | required
  | optional
  | many
  deriving BEq, DecidableEq, Repr

structure QueryField where
  name : String
  domain : Domain
  multiplicity : QueryMultiplicity
  deriving BEq, DecidableEq, Repr

structure Query (α : Type) where
  private mk ::
  names : List String
  extensions : Nat
  decode : List String → QueryEntries → Except Error α
  encode : α → QueryEntries
  fields : List QueryField

private def values (name : String) (entries : QueryEntries) : List String :=
  entries.filterMap fun (key, value) => if key == name then some value else none

def Query.empty : Query Unit := ⟨[], 0, fun _ _ => .ok (), fun _ => [], []⟩

def Query.required (name : String) (scalar : Scalar α) : Query α :=
  ⟨[name], 0, fun _ entries => match values name entries with
    | [] => .error (.missingQuery name)
    | [value] => scalar.decode value
    | _ => .error (.repeatedQuery name), fun value => [(name, scalar.encode value)],
    [⟨name, scalar.domain, .required⟩]⟩

def Query.optional (name : String) (scalar : Scalar α) : Query (Option α) :=
  ⟨[name], 0, fun _ entries => match values name entries with
    | [] => .ok none
    | [value] => return some (← scalar.decode value)
    | _ => .error (.repeatedQuery name),
    fun value => value.toList.map fun item => (name, scalar.encode item),
    [⟨name, scalar.domain, .optional⟩]⟩

def Query.many (name : String) (scalar : Scalar α) : Query (List α) :=
  ⟨[name], 0, fun _ entries => (values name entries).mapM scalar.decode,
    fun input => input.map fun item => (name, scalar.encode item),
    [⟨name, scalar.domain, .many⟩]⟩

def Query.extra : Query QueryEntries :=
  ⟨[], 1, fun known entries => .ok (entries.filter fun (key, _) => !known.contains key), id, []⟩

def Query.pair (left : Query α) (right : Query β) : Query (α × β) :=
  ⟨left.names ++ right.names, left.extensions + right.extensions,
    fun known entries => return (← left.decode known entries, ← right.decode known entries),
    fun input => left.encode input.1 ++ right.encode input.2, left.fields ++ right.fields⟩

structure Case (α : Type) where
  name : String
  pieces : List Piece
  names : List String
  extensions : Nat
  priority : Nat := 0
  fields : List QueryField := []
  decode : Target → Except Error α
  encode : α → Option Target

structure Pattern (α : Type) where
  private mk ::
  cases : List (Case α)

def Pattern.route (name : String) (path : Path α) (query : Query β) : Pattern (α × β) :=
  ⟨[{ name, pieces := path.pieces, names := query.names, extensions := query.extensions,
      fields := query.fields,
      decode := fun target => do
        if query.extensions == 0 then
          for (key, _) in target.query do
            unless query.names.contains key do throw (.unknownQuery key)
        return (← path.decode target.segments, ← query.decode query.names target.query),
      encode := fun value => some ⟨path.encode value.1, query.encode value.2⟩ }]⟩

def Pattern.or (left : Pattern α) (right : Pattern β) : Pattern (Sum α β) :=
  ⟨(left.cases.map fun entry => { entry with
      decode := fun target => return .inl (← entry.decode target),
      encode := fun value => match value with | .inl value => entry.encode value | .inr _ => none }) ++
    (right.cases.map fun entry => { entry with
      decode := fun target => return .inr (← entry.decode target),
      encode := fun value => match value with | .inr value => entry.encode value | .inl _ => none })⟩

def Pattern.prioritize (priority : Nat) (pattern : Pattern α) : Pattern α :=
  ⟨pattern.cases.map fun entry => { entry with priority }⟩

def Pattern.map (decode : α → β) (encode : β → Option α) (pattern : Pattern α) : Pattern β :=
  ⟨pattern.cases.map fun entry => { entry with
    decode := fun target => decode <$> entry.decode target
    encode := fun value => (encode value).bind entry.encode }⟩

structure Router (α : Type) where
  private mk ::
  cases : List (Case α)
  limits : Limits

private def duplicate : List String → Option String
  | [] => none
  | name :: names => if names.contains name then some name else duplicate names

def Router.compile (pattern : Pattern α) (limits : Limits := {}) : Except Error (Router α) := do
  if let some name := duplicate (pattern.cases.map (·.name)) then throw (.duplicateName name)
  for entry in pattern.cases do
    if entry.name.isEmpty || entry.pieces.isEmpty || entry.extensions > 1 then throw (.invalidPattern entry.name)
    for piece in entry.pieces do
      if let .literal value := piece then
        unless validSegment value do throw (.invalidPattern entry.name)
    if let some name := duplicate entry.names then throw (.duplicateName name)
    for other in pattern.cases do
      if entry.name != other.name && entry.priority == other.priority && overlaps entry.pieces other.pieces then
        throw (.overlapping entry.name other.name)
  return ⟨pattern.cases, limits⟩

private def select (entries : List (Case α)) (segments : List String) : Option (Case α) :=
  entries.foldl (fun chosen entry =>
    if matchesPath entry.pieces segments then
      match chosen with
      | none => some entry
      | some previous => if entry.priority > previous.priority then some entry else chosen
    else chosen) none

def Router.checked (pattern : Pattern α) (limits : Limits := {})
    (valid : (Router.compile pattern limits).isOk = true := by cbv) : Router α := by
  cases result : Router.compile pattern limits with
  | ok router => exact router
  | error error => simp [result, Except.isOk, Except.toBool] at valid

def Router.parse (router : Router α) (input : String) : Except Error (Option α) := do
  let target ← Target.parse input router.limits
  match select router.cases target.segments with
  | none => return none
  | some entry => return some (← entry.decode target)

def Router.build [DecidableEq α] (router : Router α) (value : α) : Except Error String := do
  let some target := router.cases.findSome? (fun entry => entry.encode value) | throw .unbuildable
  let url := target.print
  match router.parse url with
  | .ok (some parsed) => if parsed = value then return url else throw .unbuildable
  | _ => throw .unbuildable

def Router.canonicalize [DecidableEq α] (router : Router α) (input : String) : Except Error (Option String) := do
  match ← router.parse input with
  | none => return none
  | some value => return some (← router.build value)

end Web.Route
