import Init

namespace Web.Css

structure Decimal where
  coefficient : Int
  scale : Nat := 0
  deriving DecidableEq, Repr

instance (n : Nat) : OfNat Decimal n := ⟨⟨Int.ofNat n, 0⟩⟩
instance : Neg Decimal := ⟨fun n => { n with coefficient := -n.coefficient }⟩
instance : OfScientific Decimal := ⟨fun mantissa exponentSign decimalExponent =>
  if exponentSign then ⟨Int.ofNat mantissa, decimalExponent⟩
  else ⟨Int.ofNat (mantissa * 10 ^ decimalExponent), 0⟩⟩

def Decimal.render (value : Decimal) : String :=
  let digits := toString value.coefficient.natAbs
  let sign := if value.coefficient < 0 then "-" else ""
  if value.scale == 0 then sign ++ digits
  else
    let padded := String.ofList (List.replicate (value.scale + 1 - digits.length) '0') ++ digits
    let split := padded.length - value.scale
    sign ++ String.ofList (padded.toList.take split) ++ "." ++
      String.ofList (padded.toList.drop split)

def Decimal.compare (left right : Decimal) : Ordering :=
  Ord.compare (left.coefficient * Int.ofNat (10 ^ right.scale))
    (right.coefficient * Int.ofNat (10 ^ left.scale))

def Decimal.isNegative (value : Decimal) : Bool := value.coefficient < 0

def Decimal.isBetween (value lower upper : Decimal) : Bool :=
  value.compare lower != .lt && value.compare upper != .gt

def Decimal.nonnegative (value : Decimal) : Bool := value.coefficient ≥ 0

def Decimal.unitInterval (value : Decimal) : Bool :=
  value.coefficient ≥ 0 && value.coefficient ≤ Int.ofNat (10 ^ value.scale)

structure ClassName where
  name : String
  deriving DecidableEq, Repr

structure Id where
  name : String
  deriving DecidableEq, Repr

structure CustomPropertyName where
  name : String
  deriving DecidableEq, Repr

structure AnimationName where
  name : String
  deriving DecidableEq, Repr

structure AssetId where
  name : String
  deriving DecidableEq, Repr

def ClassName.named : String → ClassName := ClassName.mk
def Id.named : String → Id := Id.mk
def CustomPropertyName.named : String → CustomPropertyName := CustomPropertyName.mk
def AnimationName.named : String → AnimationName := AnimationName.mk
def AssetId.named : String → AssetId := AssetId.mk

private def hexadecimal (n : Nat) : String :=
  String.ofList (Nat.toDigits 16 n)

private def escapedCodepoint (c : Char) : String := "\\" ++ hexadecimal c.toNat ++ " "

private def asciiDigit (c : Char) : Bool := c ≥ '0' && c ≤ '9'
private def asciiLetter (c : Char) : Bool := (c ≥ 'a' && c ≤ 'z') || (c ≥ 'A' && c ≤ 'Z')

def identifier (name : String) : Except String String := do
  if name.isEmpty then throw "CSS identifiers must not be empty"
  if name.contains '\x00' then throw "CSS identifiers must not contain a null character"
  let chars := name.toList
  let firstHyphen := chars.head? == some '-'
  let escaped := chars.zipIdx |>.map fun (c, index) =>
    if c.toNat ≤ 31 || c.toNat == 127 || (index == 0 && asciiDigit c) ||
        (index == 1 && firstHyphen && asciiDigit c) then escapedCodepoint c
    else if c == '-' && chars.length == 1 then "\\-"
    else if c.toNat ≥ 128 || asciiLetter c || asciiDigit c || c == '-' || c == '_' then
      String.singleton c
    else "\\" ++ String.singleton c
  return String.join escaped

def quoted (value : String) : Except String String := do
  if value.contains '\x00' then throw "CSS strings must not contain a null character"
  let escaped := value.toList.map fun c =>
    if c == '"' || c == '\\' then "\\" ++ String.singleton c
    else if c.toNat ≤ 31 || c.toNat == 127 then escapedCodepoint c
    else String.singleton c
  return "\"" ++ String.join escaped ++ "\""

def ClassName.validate (value : ClassName) : Except String Unit := do
  if value.name.isEmpty || value.name.toList.any (fun c => c.isWhitespace || c.toNat == 0) then
    throw "Class names must be nonempty HTML class tokens"

def Id.validate (value : Id) : Except String Unit := do
  if value.name.isEmpty || value.name.toList.any (fun c => c.isWhitespace || c.toNat == 0) then
    throw "IDs must be nonempty and contain no whitespace"

def CustomPropertyName.render (value : CustomPropertyName) : Except String String := do
  if !value.name.startsWith "--" || value.name == "--" then
    throw "Custom property names must begin with -- and contain a name"
  identifier value.name

def AnimationName.render (value : AnimationName) : Except String String := do
  if ["none", "initial", "inherit", "unset", "revert", "revert-layer", "default"].contains
      value.name.toLower then throw "Reserved animation name"
  identifier value.name

inductive Arithmetic where
  | add | subtract | multiply | divide
  deriving DecidableEq, Repr

inductive Value where
  | ident (name : String)
  | string (text : String)
  | url (url : String)
  | asset (id : AssetId)
  | number (number : Decimal)
  | dimension (number : Decimal) (unit : String)
  | percentage (number : Decimal)
  | function (name : String) (arguments : List Value)
  | space (values : List Value)
  | comma (values : List Value)
  | slash (left right : Value)
  | group (value : Value)
  | brackets (values : List Value)
  | binary (operator : Arithmetic) (left right : Value)
  | rgba (red green blue : Nat) (alpha : Decimal)
  | hexColor (digits : String)
  | customProperty (name : CustomPropertyName) (fallback : Option Value)

abbrev AssetResolver := AssetId → Except String String

def noAssets (id : AssetId) : Except String String :=
  .error ("Undeclared CSS asset: " ++ id.name)

def Value.render (value : Value) (resolve : AssetResolver := noAssets) : Except String String := do
  match value with
  | .ident name => identifier name
  | .string text => quoted text
  | .url address => return "url(" ++ (← quoted address) ++ ")"
  | .asset id => return "url(" ++ (← quoted (← resolve id)) ++ ")"
  | .number scalar => return scalar.render
  | .dimension scalar unit =>
      if unit.isEmpty || !unit.toList.all asciiLetter then throw "Invalid CSS dimension unit"
      return scalar.render ++ unit
  | .percentage scalar => return scalar.render ++ "%"
  | .function name arguments =>
      let name ← identifier name
      let arguments ← arguments.mapM fun argument => argument.render resolve
      return name ++ "(" ++ String.intercalate ", " arguments ++ ")"
  | .space values =>
      let values ← values.mapM fun child => child.render resolve
      if values.isEmpty then throw "CSS value sequences must not be empty"
      return String.intercalate " " values
  | .comma values =>
      let values ← values.mapM fun child => child.render resolve
      if values.isEmpty then throw "CSS value sequences must not be empty"
      return String.intercalate ", " values
  | .slash left right => return (← left.render resolve) ++ " / " ++ (← right.render resolve)
  | .group value => return "(" ++ (← value.render resolve) ++ ")"
  | .brackets values =>
      return "[" ++ String.intercalate " " (← values.mapM fun child => child.render resolve) ++ "]"
  | .binary operator left right =>
      let operator := match operator with
        | .add => " + " | .subtract => " - " | .multiply => " * " | .divide => " / "
      return "(" ++ (← left.render resolve) ++ operator ++ (← right.render resolve) ++ ")"
  | .hexColor digits =>
      if ![3, 4, 6, 8].contains digits.length || !digits.toList.all (fun c =>
          asciiDigit c || (c ≥ 'a' && c ≤ 'f') || (c ≥ 'A' && c ≤ 'F')) then
        throw "Hex colors require 3, 4, 6, or 8 hexadecimal digits without #"
      return "#" ++ digits
  | .customProperty name fallback =>
      let name ← name.render
      let fallback ← match fallback with
        | none => pure ""
        | some child => (fun text => ", " ++ text) <$> child.render resolve
      return "var(" ++ name ++ fallback ++ ")"
  | .rgba red green blue alpha =>
      if red > 255 || green > 255 || blue > 255 then throw "RGB channels must be between 0 and 255"
      if !alpha.unitInterval then throw "Color alpha must be between 0 and 1"
      return "rgba(" ++ toString red ++ ", " ++ toString green ++ ", " ++ toString blue ++
        ", " ++ alpha.render ++ ")"
termination_by sizeOf value

instance : Repr Value where
  reprPrec value _ := repr (value.render (fun asset => pure ("asset:" ++ asset.name)))

def Value.assets : Value → List AssetId
  | .asset id => [id]
  | .function _ values | .space values | .comma values | .brackets values => values.flatMap assets
  | .slash left right | .binary _ left right => assets left ++ assets right
  | .group value => assets value
  | .customProperty _ (some value) => assets value
  | _ => []
termination_by value => sizeOf value

def Value.validate (value : Value) : Except String Unit := do
  discard <| value.render (fun asset => pure asset.name)

class ToValue (α : Type) where
  toValue : α → Value

export ToValue (toValue)

class FromValue (α : Type) where
  fromValue : Value → α

export FromValue (fromValue)

instance : ToValue Value := ⟨id⟩
instance : FromValue Value := ⟨id⟩

inductive Dimension where
  | number | integer | length | lengthPercentage | angle | time | fraction
  deriving DecidableEq, Repr

structure Numeric (kind : Dimension) where
  value : Value
  deriving Repr

instance : ToValue (Numeric kind) := ⟨Numeric.value⟩
instance : FromValue (Numeric kind) := ⟨Numeric.mk⟩

abbrev Number := Numeric .number
abbrev Integer := Numeric .integer
abbrev Length := Numeric .length
abbrev LengthPercentage := Numeric .lengthPercentage
abbrev Angle := Numeric .angle
abbrev Time := Numeric .time
abbrev Fraction := Numeric .fraction

def number (value : Decimal) : Number := ⟨.number value⟩
def integer (value : Int) : Integer := ⟨.number ⟨value, 0⟩⟩
def percent (value : Decimal) : LengthPercentage := ⟨.percentage value⟩
def Length.toPercentage (value : Length) : LengthPercentage := ⟨value.value⟩
instance : Coe Length LengthPercentage := ⟨Length.toPercentage⟩
instance : Coe Integer Number := ⟨fun value => ⟨value.value⟩⟩

instance (n : Nat) : OfNat Number n := ⟨number ⟨Int.ofNat n, 0⟩⟩
instance (n : Nat) : OfNat Integer n := ⟨integer (Int.ofNat n)⟩
instance : OfScientific Number := ⟨fun m s e => number (OfScientific.ofScientific m s e)⟩

class ArithmeticDimension (kind : Dimension) : Prop where
  supported : kind != .fraction

instance : ArithmeticDimension .number := ⟨by decide⟩
instance : ArithmeticDimension .integer := ⟨by decide⟩
instance : ArithmeticDimension .length := ⟨by decide⟩
instance : ArithmeticDimension .lengthPercentage := ⟨by decide⟩
instance : ArithmeticDimension .angle := ⟨by decide⟩
instance : ArithmeticDimension .time := ⟨by decide⟩

def Numeric.calc [ArithmeticDimension kind] (value : Numeric kind) : Numeric kind := ⟨.function "calc" [value.value]⟩
def Numeric.add [ArithmeticDimension kind] (left right : Numeric kind) : Numeric kind :=
  ⟨.function "calc" [.binary .add left.value right.value]⟩
def Numeric.sub [ArithmeticDimension kind] (left right : Numeric kind) : Numeric kind :=
  ⟨.function "calc" [.binary .subtract left.value right.value]⟩
def Numeric.scale [ArithmeticDimension kind] (value : Numeric kind) (factor : Number) : Numeric kind :=
  ⟨.function "calc" [.binary .multiply value.value factor.value]⟩
def Numeric.divide [ArithmeticDimension kind] (value : Numeric kind) (divisor : Number) : Numeric kind :=
  ⟨.function "calc" [.binary .divide value.value divisor.value]⟩
def Numeric.min [ArithmeticDimension kind] (first : Numeric kind) (rest : List (Numeric kind)) : Numeric kind :=
  ⟨.function "min" (first.value :: rest.map Numeric.value)⟩
def Numeric.max [ArithmeticDimension kind] (first : Numeric kind) (rest : List (Numeric kind)) : Numeric kind :=
  ⟨.function "max" (first.value :: rest.map Numeric.value)⟩
def Numeric.clamp [ArithmeticDimension kind] (minimum preferred maximum : Numeric kind) : Numeric kind :=
  ⟨.function "clamp" [minimum.value, preferred.value, maximum.value]⟩

inductive RoundingStrategy where
  | nearest | up | down | toZero
  deriving DecidableEq, Repr

def RoundingStrategy.value : RoundingStrategy → Value
  | .nearest => .ident "nearest"
  | .up => .ident "up"
  | .down => .ident "down"
  | .toZero => .ident "to-zero"

def Numeric.round [ArithmeticDimension kind] (value interval : Numeric kind)
    (strategy : RoundingStrategy := .nearest) : Numeric kind :=
  ⟨.function "round" [strategy.value, value.value, interval.value]⟩

def Number.round (value : Number) (strategy : RoundingStrategy := .nearest) : Number :=
  ⟨.function "round" [strategy.value, value.value]⟩
def Numeric.mod [ArithmeticDimension kind] (value divisor : Numeric kind) : Numeric kind :=
  ⟨.function "mod" [value.value, divisor.value]⟩
def Numeric.rem [ArithmeticDimension kind] (value divisor : Numeric kind) : Numeric kind :=
  ⟨.function "rem" [value.value, divisor.value]⟩
def Numeric.abs [ArithmeticDimension kind] (value : Numeric kind) : Numeric kind :=
  ⟨.function "abs" [value.value]⟩
def Numeric.sign [ArithmeticDimension kind] (value : Numeric kind) : Number :=
  ⟨.function "sign" [value.value]⟩
def Numeric.hypot [ArithmeticDimension kind] (first : Numeric kind) (rest : List (Numeric kind)) : Numeric kind :=
  ⟨.function "hypot" (first.value :: rest.map Numeric.value)⟩
def Numeric.atan2 [ArithmeticDimension kind] (y x : Numeric kind) : Angle :=
  ⟨.function "atan2" [y.value, x.value]⟩
def Angle.sin (value : Angle) : Number := ⟨.function "sin" [value.value]⟩
def Angle.cos (value : Angle) : Number := ⟨.function "cos" [value.value]⟩
def Angle.tan (value : Angle) : Number := ⟨.function "tan" [value.value]⟩
def Number.pi : Number := ⟨.function "calc" [.ident "pi"]⟩
def Number.e : Number := ⟨.function "calc" [.ident "e"]⟩
def Number.sin (value : Number) : Number := ⟨.function "sin" [value.value]⟩
def Number.cos (value : Number) : Number := ⟨.function "cos" [value.value]⟩
def Number.tan (value : Number) : Number := ⟨.function "tan" [value.value]⟩
def Number.asin (value : Number) : Angle := ⟨.function "asin" [value.value]⟩
def Number.acos (value : Number) : Angle := ⟨.function "acos" [value.value]⟩
def Number.atan (value : Number) : Angle := ⟨.function "atan" [value.value]⟩
def Number.pow (base exponent : Number) : Number := ⟨.function "pow" [base.value, exponent.value]⟩
def Number.sqrt (value : Number) : Number := ⟨.function "sqrt" [value.value]⟩
def Number.log (value : Number) (base : Option Number := none) : Number :=
  ⟨.function "log" (value.value :: (base.toList.map Numeric.value))⟩
def Number.exp (value : Number) : Number := ⟨.function "exp" [value.value]⟩

instance [ArithmeticDimension kind] : Add (Numeric kind) := ⟨Numeric.add⟩
instance [ArithmeticDimension kind] : Sub (Numeric kind) := ⟨Numeric.sub⟩
def Numeric.neg [ArithmeticDimension kind] (value : Numeric kind) : Numeric kind :=
  match value.value with
  | .number scalar => ⟨.number (-scalar)⟩
  | .dimension scalar unit => ⟨.dimension (-scalar) unit⟩
  | .percentage scalar => ⟨.percentage (-scalar)⟩
  | _ => value.scale (number (-1))

instance [ArithmeticDimension kind] : Neg (Numeric kind) := ⟨Numeric.neg⟩

private def length (unit : String) (value : Decimal) : Length := ⟨.dimension value unit⟩
def px := length "px"
def em := length "em"
def rem := length "rem"
def ex := length "ex"
def ch := length "ch"
def cap := length "cap"
def ic := length "ic"
def lh := length "lh"
def rlh := length "rlh"
def vw := length "vw"
def vh := length "vh"
def vi := length "vi"
def vb := length "vb"
def vmin := length "vmin"
def vmax := length "vmax"
def svw := length "svw"
def svh := length "svh"
def lvw := length "lvw"
def lvh := length "lvh"
def svi := length "svi"
def svb := length "svb"
def svmin := length "svmin"
def svmax := length "svmax"
def lvi := length "lvi"
def lvb := length "lvb"
def lvmin := length "lvmin"
def lvmax := length "lvmax"
def dvw := length "dvw"
def dvh := length "dvh"
def dvi := length "dvi"
def dvb := length "dvb"
def dvmin := length "dvmin"
def dvmax := length "dvmax"
def cm := length "cm"
def mm := length "mm"
def quarterMillimeters := length "Q"
def inches := length "in"
def pt := length "pt"
def pc := length "pc"
def fr (value : Decimal) : Fraction := ⟨.dimension value "fr"⟩
def deg (value : Decimal) : Angle := ⟨.dimension value "deg"⟩
def radians (value : Decimal) : Angle := ⟨.dimension value "rad"⟩
def turns (value : Decimal) : Angle := ⟨.dimension value "turn"⟩
def seconds (value : Decimal) : Time := ⟨.dimension value "s"⟩
def milliseconds (value : Decimal) : Time := ⟨.dimension value "ms"⟩

structure Color where
  value : Value
  deriving Repr

instance : ToValue Color := ⟨Color.value⟩
instance : FromValue Color := ⟨Color.mk⟩

def hexColor (digits : String) : Color := ⟨.hexColor digits⟩

def rgb (red green blue : Nat) : Color := ⟨.rgba red green blue 1⟩
def rgba (red green blue : Nat) (alpha : Decimal) : Color := ⟨.rgba red green blue alpha⟩
def hsl (hue : Angle) (saturation lightness : Decimal) : Color :=
  ⟨.function "hsl" [hue.value, .percentage saturation, .percentage lightness]⟩
def hsla (hue : Angle) (saturation lightness alpha : Decimal) : Color :=
  ⟨.function "hsl" [.slash (.space [hue.value, .percentage saturation,
    .percentage lightness]) (.number alpha)]⟩
def Color.relativeRgb (origin : Color)
    (red : Number := ⟨.ident "r"⟩) (green : Number := ⟨.ident "g"⟩)
    (blue : Number := ⟨.ident "b"⟩) (alpha : Option Number := none) : Color :=
  let channels := Value.space [.ident "from", origin.value, red.value, green.value, blue.value]
  ⟨.function "rgb" [match alpha with | none => channels | some alpha => .slash channels alpha.value]⟩

def transparent : Color := ⟨.ident "transparent"⟩
def currentColor : Color := ⟨.ident "currentColor"⟩
def black : Color := rgb 0 0 0
def white : Color := rgb 255 255 255
def red : Color := rgb 255 0 0
def green : Color := rgb 0 128 0
def blue : Color := rgb 0 0 255

structure Variable (α : Type) where
  name : CustomPropertyName
  deriving Repr

def Variable.named (name : String) : Variable α := ⟨.named name⟩

def Variable.value (binding : Variable α) (fallback : Option α := none) [ToValue α] : Value :=
  .customProperty binding.name (fallback.map toValue)

def Variable.reference (binding : Variable α) (fallback : Option α := none)
    [ToValue α] [FromValue α] : α := fromValue (binding.value fallback)

end Web.Css
