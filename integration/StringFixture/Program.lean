namespace Web.Integration.StringFixture

@[noinline]
def hashText (text : String) : UInt64 := text.hash

def hashInputs : List String :=
  (List.range 41).map (fun size => String.ofList (List.replicate size 'x')) ++
  ["a\x00b", "🦀", "é", "é", "Content-Type", "x-request-id", "a🦀éz🦀éz"]

def hashResults : List String := hashInputs.map (fun value => toString (hashText value))

@[noinline]
def copyBytes (source destination : Array UInt8) (sourceOffset destinationOffset length : Nat)
    (exact : Bool) : Array UInt8 :=
  (ByteArray.copySlice ⟨source⟩ sourceOffset ⟨destination⟩ destinationOffset length exact).data

def copyResults : List (Array UInt8) :=
  let source := #[1, 2, 3, 4]
  let destination := #[9, 8, 7, 6, 5]
  [copyBytes source destination 1 2 2 true,
   copyBytes source destination 3 1 100 false,
   copyBytes source destination 100 0 2 true,
   copyBytes source destination 1 100 2 true,
   copyBytes source source 0 1 3 true,
   copyBytes source destination 4 100 10 false,
   copyBytes #[] destination 0 2 10 true,
   copyBytes source #[] 1 0 10 false]

@[noinline]
def compareBytes (left right : String) (leftStart rightStart length : Nat) : Nat :=
  if hl : (⟨length⟩ : String.Pos.Raw).offsetBy ⟨leftStart⟩ ≤ left.rawEndPos then
    if hr : (⟨length⟩ : String.Pos.Raw).offsetBy ⟨rightStart⟩ ≤ right.rawEndPos then
      if String.Slice.Pattern.Internal.memcmpStr left right ⟨leftStart⟩ ⟨rightStart⟩ ⟨length⟩ hl hr then 1 else 0
    else 2
  else 2

@[noinline]
def slicedPredicates (left right : String) (leftSkip leftTake rightSkip rightTake : Nat) : Nat :=
  let input := (left.drop leftSkip).take leftTake
  let pattern := (right.drop rightSkip).take rightTake
  (if input.startsWith pattern then 1 else 0) + (if input.endsWith pattern then 2 else 0)

def byteResults : List Nat := [
  compareBytes "onclick" "on" 0 0 2,
  compareBytes "on" "onclick" 0 0 3,
  compareBytes "a🦀éz" "x🦀éy" 1 1 7,
  compareBytes "🦀" "😀" 0 0 2,
  compareBytes "🦀" "😀" 0 0 3,
  compareBytes "🦀" "😀" 3 3 1,
  compareBytes "é" "ê" 1 1 1,
  compareBytes "é" "é" 0 0 2,
  compareBytes "a\x00b" "x\x00b" 1 1 2,
  compareBytes "a\x00b" "a\x00c" 0 0 3,
  compareBytes "🦀" "é" 4 2 0,
  compareBytes "" "" 0 0 0,
  compareBytes "" "x" 1 0 0,
  compareBytes "a" "a" 0 0 2,
  compareBytes "abc" "xyz" 9007199254740993 0 0,
  compareBytes "abc" "xyz" 0 0 18446744073709551616]

def sliceResults : List Nat := [
  slicedPredicates "a🦀éz" "x🦀éy" 1 3 1 3,
  slicedPredicates "a🦀éz" "x🦀y" 1 3 1 1,
  slicedPredicates "a🦀éz" "x́y" 1 3 1 1,
  slicedPredicates "a🦀éz" "xéy" 1 3 1 2,
  slicedPredicates "aéz" "xéy" 1 1 1 2,
  slicedPredicates "a\x00bz" "x\x00y" 1 2 1 1,
  slicedPredicates "abc" "xyz" 99 10 99 10,
  slicedPredicates "abc" "xyz" 0 3 99 10,
  slicedPredicates "abc" "xyz" 99 10 0 3]

@[noinline]
def extractRaw (text : String) (start stop : Nat) : String :=
  String.Pos.Raw.extract text ⟨start⟩ ⟨stop⟩

@[noinline]
def extractChecked (text : String) (start stop : Nat) : String :=
  match text.pos? ⟨start⟩, text.pos? ⟨stop⟩ with
  | some first, some last => text.extract first last
  | _, _ => "<invalid>"

def extractionInputs : List (String × Nat × Nat) :=
  ["", "a", "a🦀éz", "a\x00b"].flatMap fun text =>
    let positions := List.range (text.utf8ByteSize + 2) ++ [2 ^ 80, 2 ^ 81]
    positions.flatMap fun start => positions.map fun stop => (text, start, stop)

def rawExtractionResults : List String :=
  extractionInputs.map fun (text, start, stop) => extractRaw text start stop

def checkedExtractionResults : List String :=
  extractionInputs.map fun (text, start, stop) => extractChecked text start stop

end Web.Integration.StringFixture
