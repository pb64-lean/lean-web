import Core.Transition
import Html.Model
import Codec.Model

namespace Web.Integration.DevStateFixture

structure State where
  limit : Nat
  count : { value : Nat // value ≤ limit }
  title : String

def initial (limit : Nat) : State := ⟨limit, ⟨0, Nat.zero_le limit⟩, "fresh"⟩
def stateCount (state : State) : Nat := state.count.val
def stateLimit (state : State) : Nat := state.limit
def invariant (state : State) : Bool := state.count.val ≤ state.limit && !state.title.isEmpty

def makeState (limit count : Nat) (title : String) : Except Codec.Error State :=
  if bound : count ≤ limit then .ok ⟨limit, ⟨count, bound⟩, title⟩
  else .error { kind := .invalidValue "count exceeds the current limit" }

def stateSchema : Codec.Schema (Nat × String) := ⟨"dev-state", 2, Codec.pair Codec.nat Codec.string⟩
def oldStateSchema : Codec.Schema Nat := ⟨"dev-state", 1, Codec.nat⟩

private def encoded (result : Except Codec.Error String) : String := result.toOption.getD ""
private def values (result : Except Codec.Error α) : Array α :=
  match result with | .ok value => #[value] | .error _ => #[]

def encodeState (state : State) : String := encoded (stateSchema.encode (state.count.val, state.title))
def encodeOld (count : Nat) : String := encoded (oldStateSchema.encode count)
def encodeDraft (count : Nat) (title : String) : String := encoded (stateSchema.encode (count, title))
def decodeState (limit : Nat) (text : String) : Array State := values do
  let (count, title) ← stateSchema.decode text
  makeState limit count title

def migrateState (limit version : Nat) (text : String) : Array State :=
  if version == 1 then values do
    let count ← oldStateSchema.decode text
    makeState limit count "migrated"
  else #[]

def effects : EffectSig where
  Operation := Nat
  Result _ := Nat
  Error _ := String

inductive Msg where
  | add (value : Nat)
  | write (value : Nat)
  | arrived (value : Nat)
  | failed (value : String)

def add := Msg.add
def write := Msg.write

def inputCodec : Codec Msg where
  encode
    | .add value => .array [.string "add", Codec.nat.encode value]
    | .write value => .array [.string "write", Codec.nat.encode value]
    | .arrived value => .array [.string "arrived", Codec.nat.encode value]
    | .failed value => .array [.string "failed", .string value]
  decode
    | .array [.string "add", value] => Msg.add <$> Codec.nat.decode value
    | .array [.string "write", value] => Msg.write <$> Codec.nat.decode value
    | .array [.string "arrived", value] => Msg.arrived <$> Codec.nat.decode value
    | .array [.string "failed", .string value] => .ok (.failed value)
    | _ => .error { kind := .expected "development input" }

def inputSchema : Codec.Schema Msg := ⟨"dev-input", 1, inputCodec⟩
def operationSchema : Codec.Schema Nat := ⟨"dev-operation", 1, Codec.nat⟩
def outcomeSchema : Codec.Schema (String ⊕ Nat) := ⟨"dev-outcome", 1, Codec.sum Codec.string Codec.nat⟩
def encodeInput (value : Msg) : String := encoded (inputSchema.encode value)
def decodeInput (text : String) : Array Msg := values (inputSchema.decode text)
def encodeOperation (value : Nat) : String := encoded (operationSchema.encode value)
def encodeOutcome (success : Bool) (value : Nat) (error : String) : String :=
  encoded (outcomeSchema.encode (if success then .inr value else .inl error))
def decodeOutcome (text : String) : Array (String ⊕ Nat) := values (outcomeSchema.decode text)
def outcomeValues : String ⊕ Nat → Array Nat
  | .inr value => #[value] | _ => #[]
def outcomeErrors : String ⊕ Nat → Array String
  | .inl error => #[error] | _ => #[]

def activate (_state : State) : Plan effects Msg := .empty
def update (state : State) : Msg → Step effects State Msg Empty
  | .add value | .arrived value => .stay {
      state with count := ⟨min (state.count.val + value) state.limit, Nat.min_le_right _ _⟩ }
  | .failed _ => .stay state
  | .write value => ⟨state, .single (.start ⟨"write"⟩ (TaskStart.ofTask
      (Task.perform (effects := effects) value) Msg.arrived Msg.failed)), []⟩

def view (state : State) : Html Msg :=
  .element ⟨.html, "output"⟩ [] [] [] [.text (toString state.count.val)]

end Web.Integration.DevStateFixture
