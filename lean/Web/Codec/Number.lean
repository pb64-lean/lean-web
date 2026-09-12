namespace Web.Codec

private def digit (character : Char) : Bool :=
  '0' ≤ character && character ≤ '9'

private def integerPart : List Char → Option (List Char)
  | '0' :: rest => some rest
  | first :: rest =>
    if '1' ≤ first && first ≤ '9' then some (rest.dropWhile digit) else none
  | [] => none

private def nonemptyDigits : List Char → Option (List Char)
  | first :: rest => if digit first then some (rest.dropWhile digit) else none
  | [] => none

def validNumber (value : String) : Bool := Id.run do
  let characters := match value.toList with
    | '-' :: rest => rest
    | rest => rest
  let some rest := integerPart characters | return false
  let rest ← match rest with
    | '.' :: rest => match nonemptyDigits rest with
      | some rest => pure rest
      | none => return false
    | rest => pure rest
  match rest with
  | ('e' :: rest) | ('E' :: rest) =>
    let digits := match rest with
      | '+' :: rest | '-' :: rest => rest
      | rest => rest
    return match nonemptyDigits digits with
      | some rest => rest.isEmpty
      | none => false
  | rest => return rest.isEmpty

end Web.Codec
