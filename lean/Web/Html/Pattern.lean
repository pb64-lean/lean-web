namespace Web.Html.Immediate

inductive Pattern where
  | literal (value : String)
  | any
  | range (first last : Char)
  | sequence (patterns : List Pattern)
  | choice (patterns : List Pattern)
  | star (pattern : Pattern)
  deriving Repr, BEq

def Pattern.digit : Pattern := .range '0' '9'
def Pattern.optional (pattern : Pattern) : Pattern := .choice [.literal "", pattern]
def Pattern.some (pattern : Pattern) : Pattern := .sequence [pattern, .star pattern]

private def repeatEnds (fuel : Nat) (step : Nat → List Nat) (frontier visited : List Nat) : List Nat :=
  match fuel with
  | 0 => visited
  | fuel + 1 =>
    let next := (frontier.flatMap fun start => (step start).filter (start < ·)).eraseDups
      |>.filter (fun position => !visited.contains position)
    if next.isEmpty then visited else repeatEnds fuel step next (visited ++ next)

private def patternEnds (input : Array Char) (start : Nat) : Pattern → List Nat
  | .literal value =>
    let chars := value.toList.toArray
    if start + chars.size ≤ input.size &&
        (List.range chars.size).all (fun offset => input[start + offset]? == chars[offset]?) then
      [start + chars.size]
    else []
  | .any => if start < input.size then [start + 1] else []
  | .range first last => match input[start]? with
      | some character => if first ≤ character && character ≤ last then [start + 1] else []
      | none => []
  | .sequence patterns => patterns.foldl (init := [start]) fun positions pattern =>
      (positions.flatMap fun position => patternEnds input position pattern).eraseDups
  | .choice patterns => (patterns.flatMap (patternEnds input start)).eraseDups
  | .star pattern => repeatEnds (input.size + 1) (fun position => patternEnds input position pattern) [start] [start]
termination_by pattern => sizeOf pattern

def Pattern.matches (pattern : Pattern) (value : String) : Bool :=
  let input := value.toList.toArray
  (patternEnds input 0 pattern).contains input.size

end Web.Html.Immediate
