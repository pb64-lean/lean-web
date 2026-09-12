namespace Web.Integration.CompilerFixture

inductive Choice where
  | empty
  | number (value : Nat)
  | pair (left right : Nat)

def sumChoice : Choice → Nat
  | .empty => 0
  | .number value => value
  | .pair left right => left + right

def choose (left right : Nat) : Nat :=
  sumChoice (.pair left right)

@[noinline] def invoke (f : Nat → Nat) (value : Nat) : Nat := f value

def captured (base value : Nat) : Nat := invoke (fun argument => base + argument) value

def countdown : Nat → Nat → Nat
  | 0, total => total
  | remaining + 1, total => countdown remaining (total + 1)

def arithmetic (left right : Nat) : Nat × Nat × Nat × Nat × Nat :=
  (left + right, left - right, left * right, left / right, left % right)

def predecessor (value : Nat) : Nat := value.pred

def signedDivision (left right : Int) : Int × Int := (left / right, left % right)

def wordArithmetic (left right : UInt64) : UInt64 × UInt64 × UInt64 :=
  (left + right, left * right, left <<< right)

def unicodeSummary (value : String) : Nat × Nat := (value.length, value.utf8ByteSize)

def appendText (left right : String) : String := left ++ right

def arrayExample (value : Nat) : Array Nat × Array Nat :=
  let original := #[1, 2, 3]
  (original, original.set! 1 value |>.push 4)

@[noinline] def joinedChoice (condition : Bool) (left right : Nat) : Nat :=
  let value := if condition then left else right
  value + 1

structure Mixed where
  count : Nat
  word : USize
  small : UInt32
  real : Float

@[noinline] def makeMixed (count : Nat) (word : USize) (small : UInt32) (real : Float) : Mixed :=
  ⟨count, word, small, real⟩

@[noinline] def readMixed (value : Mixed) : Nat × USize × UInt32 × Float :=
  (value.count, value.word, value.small, value.real)

def mixedFields (count : Nat) (word : USize) (small : UInt32) (real : Float) :
    Nat × USize × UInt32 × Float := readMixed (makeMixed count word small real)

@[noinline] def replaceChoice (value : Choice) (replacement : Nat) : Choice :=
  match value with
  | .empty => .number replacement
  | .number _ => .number replacement
  | .pair _ right => .pair replacement right

def aliasedChoice (left right replacement : Nat) : Choice × Choice :=
  let original := Choice.pair left right
  (original, replaceChoice original replacement)

def referenceValues : List Nat :=
  [choose 20 22, captured 40 2, countdown 10000 0, (arithmetic 9007199254740993 3).1,
    (unicodeSummary "A🦀é").1]

end Web.Integration.CompilerFixture
