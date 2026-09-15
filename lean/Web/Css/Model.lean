import Css.Properties
import Css.Selectors

namespace Web.Css

inductive MediaQuery where
  | minWidth (width : Length)
  | maxWidth (width : Length)
  | minHeight (height : Length)
  | maxHeight (height : Length)
  | landscape
  | portrait
  | reducedMotion
  | motionAllowed
  | dark
  | light
  | forcedColors
  | hover
  | coarsePointer
  | finePointer
  | print
  | screen
  | and (left right : MediaQuery)
  | or (left right : MediaQuery)
  | not (query : MediaQuery)
  deriving Repr

private def mediaLength (name : String) (length : Length) : Except String String := do
  match length.value with
  | .dimension value _ =>
      if value.isNegative then throw "Media query dimensions must not be negative"
  | _ => pure ()
  return "(" ++ name ++ ":" ++ (← length.value.render) ++ ")"

private def MediaQuery.condition : MediaQuery → Except String String
  | .minWidth value => mediaLength "min-width" value
  | .maxWidth value => mediaLength "max-width" value
  | .minHeight value => mediaLength "min-height" value
  | .maxHeight value => mediaLength "max-height" value
  | .landscape => pure "(orientation:landscape)"
  | .portrait => pure "(orientation:portrait)"
  | .reducedMotion => pure "(prefers-reduced-motion:reduce)"
  | .motionAllowed => pure "(prefers-reduced-motion:no-preference)"
  | .dark => pure "(prefers-color-scheme:dark)"
  | .light => pure "(prefers-color-scheme:light)"
  | .forcedColors => pure "(forced-colors:active)"
  | .hover => pure "(hover:hover)"
  | .coarsePointer => pure "(pointer:coarse)"
  | .finePointer => pure "(pointer:fine)"
  | .print | .screen => .error "Media types must appear at the start of a query"
  | .and left right => do return "(" ++ (← left.condition) ++ ") and (" ++ (← right.condition) ++ ")"
  | .or left right => do return "(" ++ (← left.condition) ++ ") or (" ++ (← right.condition) ++ ")"
  | .not query => do return "not (" ++ (← query.condition) ++ ")"

def MediaQuery.render (query : MediaQuery) : Except String String := do
  match query with
  | .print => return "print"
  | .screen => return "screen"
  | .and .print condition => return "print and (" ++ (← condition.condition) ++ ")"
  | .and .screen condition => return "screen and (" ++ (← condition.condition) ++ ")"
  | .not .print => return "not print"
  | .not .screen => return "not screen"
  | .not (.and .print condition) => return "not print and (" ++ (← condition.condition) ++ ")"
  | .not (.and .screen condition) => return "not screen and (" ++ (← condition.condition) ++ ")"
  | .or left right =>
      match query.condition with
      | .ok text => return text
      | .error _ => return (← left.render) ++ ", " ++ (← right.render)
  | _ => query.condition

inductive Supports where
  | declaration (declaration : Declaration)
  | selector (selector : Selector)
  | and (left right : Supports)
  | or (left right : Supports)
  | not (condition : Supports)
  deriving Repr

def Supports.render (condition : Supports) (resolve : AssetResolver := noAssets) : Except String String := do
  match condition with
  | .declaration value =>
      value.validate
      if value.important then throw "Supports conditions cannot contain !important"
      return "(" ++ (← identifier value.name) ++ ":" ++
        (← value.value.render resolve) ++ ")"
  | .selector value => return "selector(" ++ (← value.render) ++ ")"
  | .and left right => return "(" ++ (← left.render resolve) ++ ") and (" ++ (← right.render resolve) ++ ")"
  | .or left right => return "(" ++ (← left.render resolve) ++ ") or (" ++ (← right.render resolve) ++ ")"
  | .not child => return "not (" ++ (← child.render resolve) ++ ")"

inductive QueryComparison where
  | colon
  | equal
  | less
  | lessEqual
  | greater
  | greaterEqual
  deriving DecidableEq, Repr

def QueryComparison.render : QueryComparison → String
  | .colon => ":"
  | .equal => " = "
  | .less => " < "
  | .lessEqual => " <= "
  | .greater => " > "
  | .greaterEqual => " >= "

inductive ContainerCondition where
  | feature (name : String) (comparison : QueryComparison) (value : Value)
  | style (declaration : Declaration)
  | and (left right : ContainerCondition)
  | or (left right : ContainerCondition)
  | not (condition : ContainerCondition)
  deriving Repr

def ContainerCondition.render (condition : ContainerCondition)
    (resolve : AssetResolver := noAssets) : Except String String := do
  match condition with
  | .feature name comparison value =>
      return "(" ++ (← identifier name) ++ comparison.render ++ (← value.render resolve) ++ ")"
  | .style declaration =>
      declaration.validate
      if declaration.important then throw "Container style queries cannot contain !important"
      return "style(" ++ (← identifier declaration.name) ++ ":" ++
        (← declaration.value.render resolve) ++ ")"
  | .and left right =>
      return "(" ++ (← left.render resolve) ++ ") and (" ++ (← right.render resolve) ++ ")"
  | .or left right =>
      return "(" ++ (← left.render resolve) ++ ") or (" ++ (← right.render resolve) ++ ")"
  | .not child => return "not (" ++ (← child.render resolve) ++ ")"
termination_by sizeOf condition

structure Scope where
  root : Option (List Selector) := none
  limit : Option (List Selector) := none
  deriving Repr

def Scope.render (scope : Scope) : Except String String := do
  let root ← scope.root.mapM Selector.list
  let limit ← scope.limit.mapM Selector.list
  match root, limit with
  | none, none => return ""
  | some root, none => return " (" ++ root ++ ")"
  | none, some limit => return " to (" ++ limit ++ ")"
  | some root, some limit => return " (" ++ root ++ ") to (" ++ limit ++ ")"

namespace PropertySyntax

inductive Multiplier where
  | single
  | oneOrMore
  | commaList
  deriving DecidableEq, Repr

inductive Term where
  | type (name : String)
  | keyword (name : String)
  deriving DecidableEq, Repr

structure Component where
  term : Term
  multiplier : Multiplier := .single
  deriving DecidableEq, Repr

namespace Component

def type (name : String) : Component := { term := .type name }
def keyword (name : String) : Component := { term := .keyword name }

def oneOrMore (component : Component) : Component := { component with multiplier := .oneOrMore }
def commaList (component : Component) : Component := { component with multiplier := .commaList }

def color : Component := .type "color"
def length : Component := .type "length"
def lengthPercentage : Component := .type "length-percentage"
def number : Component := .type "number"
def integer : Component := .type "integer"
def percentage : Component := .type "percentage"
def angle : Component := .type "angle"
def time : Component := .type "time"
def customIdent : Component := .type "custom-ident"
def transformFunction : Component := .type "transform-function"
def transformList : Component := .type "transform-list"
def image : Component := .type "image"
def url : Component := .type "url"
def resolution : Component := .type "resolution"

end Component
end PropertySyntax

inductive PropertySyntax where
  | universal
  | components (syntaxes : List PropertySyntax.Component)

namespace PropertySyntax

def single (component : Component) : PropertySyntax := .components [component]
def alternatives (components : List Component) : PropertySyntax := .components components

def type (name : String) : PropertySyntax := .single (.type name)
def keyword (name : String) : PropertySyntax := .single (.keyword name)
def color : PropertySyntax := .single .color
def length : PropertySyntax := .single .length
def lengthPercentage : PropertySyntax := .single .lengthPercentage
def number : PropertySyntax := .single .number
def integer : PropertySyntax := .single .integer
def percentage : PropertySyntax := .single .percentage
def angle : PropertySyntax := .single .angle
def time : PropertySyntax := .single .time
def customIdent : PropertySyntax := .single .customIdent
def transformFunction : PropertySyntax := .single .transformFunction
def transformList : PropertySyntax := .single .transformList
def image : PropertySyntax := .single .image
def url : PropertySyntax := .single .url
def resolution : PropertySyntax := .single .resolution

private def supportedTypes : List String := [
  "color", "length", "length-percentage", "number", "integer", "percentage", "angle",
  "time", "custom-ident", "transform-function", "transform-list", "image", "url", "resolution"]

private def reservedKeyword (name : String) : Bool :=
  ["initial", "inherit", "unset", "revert", "revert-layer", "default"].contains name.toLower

private def Multiplier.render : Multiplier → String
  | .single => ""
  | .oneOrMore => "+"
  | .commaList => "#"

private def Component.render (component : Component) : Except String String := do
  let (value, preMultiplied) ← match component.term with
    | .type name => do
        unless supportedTypes.contains name do throw ("Unsupported property syntax type: " ++ name)
        pure ("<" ++ name ++ ">", name == "transform-list")
    | .keyword name => do
        if reservedKeyword name then
          throw "Property syntax keywords must be custom identifiers"
        pure (← identifier name, false)
  if component.multiplier != .single && preMultiplied then
    throw "The pre-multiplied transform-list syntax cannot have another multiplier"
  return value ++ component.multiplier.render

def render : PropertySyntax → Except String String
  | .universal => pure "*"
  | .components values => do
      if values.isEmpty then throw "Property syntax requires at least one component"
      return String.intercalate " | " (← values.mapM Component.render)

private def zero (value : Decimal) : Bool := value.coefficient == 0

private def integral (value : Decimal) : Bool :=
  value.coefficient % Int.ofNat (10 ^ value.scale) == 0

private def unitIn (unit : String) (values : List String) : Bool :=
  values.contains unit.toLower

private structure NumericType where
  length : Int := 0
  percentage : Int := 0
  angle : Int := 0
  time : Int := 0
  resolution : Int := 0
  deriving BEq

private def NumericType.combine (left right : NumericType) (sign : Int) : NumericType := {
  length := left.length + sign * right.length
  percentage := left.percentage + sign * right.percentage
  angle := left.angle + sign * right.angle
  time := left.time + sign * right.time
  resolution := left.resolution + sign * right.resolution
}

private def dimensionType (unit : String) : Option NumericType :=
  if unitIn unit ["px", "cm", "mm", "q", "in", "pc", "pt"] then some { length := 1 }
  else if unitIn unit ["deg", "grad", "rad", "turn"] then some { angle := 1 }
  else if unitIn unit ["s", "ms"] then some { time := 1 }
  else if unitIn unit ["dpi", "dpcm", "dppx", "x"] then some { resolution := 1 }
  else none

private inductive MathSignature where
  | same (minimum : Nat) (maximum : Option Nat := none)
  | scalar (minimum maximum : Nat)
  | trig
  | inverseTrig
  | atan2
  | sign
  | round
  | clamp

private def mathSignature : String → Option MathSignature
  | "calc" | "abs" => some (.same 1 (some 1))
  | "min" | "max" | "hypot" => some (.same 1)
  | "mod" | "rem" => some (.same 2 (some 2))
  | "pow" => some (.scalar 2 2)
  | "sqrt" | "exp" => some (.scalar 1 1)
  | "log" => some (.scalar 1 2)
  | "sin" | "cos" | "tan" => some .trig
  | "asin" | "acos" | "atan" => some .inverseTrig
  | "atan2" => some .atan2
  | "sign" => some .sign
  | "round" => some .round
  | "clamp" => some .clamp
  | _ => none

private def commonType (types : List NumericType) : Option NumericType := do
  let first ← types.head?
  if types.all (· == first) then some first else none

private def numericType (fuel : Nat) (lengthPercentage : Bool) (value : Value) : Option NumericType := do
  let fuel + 1 := fuel | none
  match value with
  | .number _ => some {}
  | .dimension _ unit => dimensionType unit
  | .percentage _ => some (if lengthPercentage then { length := 1 } else { percentage := 1 })
  | .ident name => if ["e", "pi", "infinity", "-infinity", "nan"].contains name.toLower then some {} else none
  | .group value => numericType fuel lengthPercentage value
  | .binary operator left right =>
    let left ← numericType fuel lengthPercentage left
    let right ← numericType fuel lengthPercentage right
    match operator with
    | .multiply => some (left.combine right 1)
    | .divide => some (left.combine right (-1))
    | .add | .subtract => commonType [left, right]
  | .function name values =>
    let signature ← mathSignature name.toLower
    let types ← match signature with
      | .round => do
        let values := match values with
          | .ident strategy :: rest =>
              if ["nearest", "up", "down", "to-zero"].contains strategy.toLower then rest else values
          | _ => values
        unless values.length == 1 || values.length == 2 do none
        let types ← values.mapM (numericType fuel lengthPercentage)
        if types.length == 1 then
          unless (← types.head?) == {} do none
        pure types
      | .clamp => do
        let [lower, preferred, upper] := values | none
        let unbounded := fun value => match value with
          | Value.ident name => name.toLower == "none" | _ => false
        (lower :: preferred :: [upper]).zipIdx |>.filterMapM fun (value, index) => do
          if index != 1 && unbounded value then return none
          return some (← numericType fuel lengthPercentage value)
      | _ => values.mapM (numericType fuel lengthPercentage)
    match signature, types with
    | .round, _ | .clamp, _ => commonType types
    | .same minimum maximum, _ =>
        if minimum ≤ types.length && maximum.all (types.length ≤ ·) then commonType types else none
    | .scalar minimum maximum, _ =>
        if minimum ≤ types.length && types.length ≤ maximum && types.all (· == {}) then some {} else none
    | .trig, [value] => if value == {} || value == { angle := 1 } then some {} else none
    | .inverseTrig, [value] => if value == {} then some { angle := 1 } else none
    | .atan2, [left, right] => (commonType [left, right]).map fun _ => { angle := 1 }
    | .sign, [_] => some {}
    | _, _ => none
  | _ => none

private def numericValue (expected : NumericType) (value : Value)
    (lengthPercentage := false) : Bool :=
  match value with
  | .number _ | .dimension _ _ | .percentage _ | .function _ _ =>
      numericType 256 lengthPercentage value == some expected
  | _ => false

private def lengthValue (value : Value) (percentages := false) : Bool :=
  (match value with | .number value => zero value | _ => false) ||
    numericValue { length := 1 } value percentages

private def angleValue (value : Value) : Bool := numericValue { angle := 1 } value
private def timeValue (value : Value) : Bool := numericValue { time := 1 } value
private def numberValue (value : Value) : Bool := numericValue {} value

private def namedColors : List String := [
  "aliceblue", "antiquewhite", "aqua", "aquamarine", "azure", "beige", "bisque", "black", "blanchedalmond", "blue", "blueviolet", "brown", "burlywood", "cadetblue", "chartreuse", "chocolate", "coral", "cornflowerblue", "cornsilk", "crimson", "cyan", "darkblue", "darkcyan", "darkgoldenrod", "darkgray", "darkgreen", "darkgrey", "darkkhaki", "darkmagenta", "darkolivegreen", "darkorange", "darkorchid", "darkred", "darksalmon", "darkseagreen", "darkslateblue", "darkslategray", "darkslategrey", "darkturquoise", "darkviolet", "deeppink", "deepskyblue", "dimgray", "dimgrey", "dodgerblue", "firebrick", "floralwhite", "forestgreen", "fuchsia", "gainsboro", "ghostwhite", "gold", "goldenrod", "gray", "green", "greenyellow", "grey", "honeydew", "hotpink", "indianred", "indigo", "ivory", "khaki", "lavender", "lavenderblush", "lawngreen", "lemonchiffon", "lightblue", "lightcoral", "lightcyan", "lightgoldenrodyellow", "lightgray", "lightgreen", "lightgrey", "lightpink", "lightsalmon", "lightseagreen", "lightskyblue", "lightslategray", "lightslategrey", "lightsteelblue", "lightyellow", "lime", "limegreen", "linen", "magenta", "maroon", "mediumaquamarine", "mediumblue", "mediumorchid", "mediumpurple", "mediumseagreen", "mediumslateblue", "mediumspringgreen", "mediumturquoise", "mediumvioletred", "midnightblue", "mintcream", "mistyrose", "moccasin", "navajowhite", "navy", "oldlace", "olive", "olivedrab", "orange", "orangered", "orchid", "palegoldenrod", "palegreen", "paleturquoise", "palevioletred", "papayawhip", "peachpuff", "peru", "pink", "plum", "powderblue", "purple", "rebeccapurple", "red", "rosybrown", "royalblue", "saddlebrown", "salmon", "sandybrown", "seagreen", "seashell", "sienna", "silver", "skyblue", "slateblue", "slategray", "slategrey", "snow", "springgreen", "steelblue", "tan", "teal", "thistle", "tomato", "transparent", "turquoise", "violet", "wheat", "white", "whitesmoke", "yellow", "yellowgreen"]

private def spaceValues (value : Value) : List Value :=
  match value with
  | .space values => values.flatMap spaceValues
  | value => [value]
termination_by sizeOf value

private def identIn (value : Value) (names : List String) : Bool :=
  match value with | .ident name => names.contains name.toLower | _ => false

private def percentageValue (value : Value) : Bool := numericValue { percentage := 1 } value
private def channelValue (value : Value) : Bool :=
  numberValue value || percentageValue value || identIn value ["none"]
private def hueValue (value : Value) : Bool := angleValue value || numberValue value || identIn value ["none"]

private def colorSpace (values : List Value) : Bool :=
  match values with
  | [.ident name] => ["srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020",
      "lab", "oklab", "xyz", "xyz-d50", "xyz-d65", "hsl", "hwb", "lch", "oklch"].contains name.toLower
  | [.ident name, .ident direction, .ident hue] =>
      ["hsl", "hwb", "lch", "oklch"].contains name.toLower &&
      ["shorter", "longer", "increasing", "decreasing"].contains direction.toLower && hue.toLower == "hue"
  | _ => false

private def modernChannels (values : List Value) : Option (List Value) :=
  match values with
  | [.slash channels alpha] => if channelValue alpha then some (spaceValues channels) else none
  | [channels] => some (spaceValues channels)
  | _ => none

private def relativeChannels (values : List Value) : Option (Value × List Value × Option Value) := do
  let (channels, alpha) ← match values with
    | [.slash channels alpha] => some (spaceValues channels, some alpha)
    | [channels] => some (spaceValues channels, none)
    | _ => none
  match channels with
  | .ident keyword :: origin :: channels =>
      if keyword.toLower == "from" then some (origin, channels, alpha) else none
  | _ => none

private def replaceChannels (names : List String) : Value → Value
  | .ident name => if names.contains name.toLower then .number 0 else .ident name
  | .function name values => .function name (values.map (replaceChannels names))
  | .group value => .group (replaceChannels names value)
  | .binary operator left right => .binary operator (replaceChannels names left) (replaceChannels names right)
  | value => value
termination_by value => sizeOf value

private def colorValueCore (fuel : Nat) (value : Value) : Bool :=
  match fuel with
  | 0 => false
  | fuel + 1 => match value with
    | .rgba _ _ _ _ | .hexColor _ => true
    | .ident name => namedColors.contains name.toLower
    | .function name values =>
      let name := name.toLower
      if let some (origin, channels, alpha) := relativeChannels values then
        let references := "alpha" :: (match name with
          | "rgb" | "rgba" => ["r", "g", "b"]
          | "hsl" | "hsla" => ["h", "s", "l"]
          | "hwb" => ["h", "w", "b"]
          | "lab" | "oklab" => ["l", "a", "b"]
          | "lch" | "oklch" => ["l", "c", "h"]
          | "color" => match channels with
              | .ident space :: _ =>
                  if ["xyz", "xyz-d50", "xyz-d65"].contains space.toLower then ["x", "y", "z"]
                  else ["r", "g", "b"]
              | _ => []
          | _ => [])
        let channels := Value.space (channels.map (replaceChannels references))
        let values := [match alpha with
          | none => channels
          | some alpha => .slash channels (replaceChannels references alpha)]
        colorValueCore fuel origin && colorValueCore fuel (.function name values)
      else
      let channels := modernChannels values
      let channel := fun value => channelValue value
      let hue := fun value => hueValue value
      if name == "rgb" || name == "rgba" then
        match channels with
        | some [r, g, b] => [r, g, b].all channel
        | _ => match values with
            | [r, g, b] | [r, g, b, _] =>
                ([r, g, b].all numberValue || [r, g, b].all percentageValue) &&
                  (values.length == 3 || (values[3]?).any (fun value => numberValue value || percentageValue value))
            | _ => false
      else if name == "hsl" || name == "hsla" || name == "hwb" then
        match channels with
        | some [h, s, l] => hue h && [s, l].all channel
        | _ => name != "hwb" && match values with
            | [h, s, l] => (angleValue h || numberValue h) && [s, l].all percentageValue
            | [h, s, l, alpha] => (angleValue h || numberValue h) && [s, l].all percentageValue &&
                (numberValue alpha || percentageValue alpha)
            | _ => false
      else if name == "lab" || name == "oklab" then
        match channels with | some [l, a, b] => [l, a, b].all channel | _ => false
      else if name == "lch" || name == "oklch" then
        match channels with | some [l, c, h] => channel l && channel c && hue h | _ => false
      else if name == "color" then
        match channels with
        | some [.ident space, r, g, b] =>
            ["srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020",
              "xyz", "xyz-d50", "xyz-d65"].contains space.toLower && [r, g, b].all channel
        | _ => false
      else if name == "color-mix" then
        let percentage := fun value => match value with
          | .percentage amount => amount.isBetween 0 100
          | value => percentageValue value
        let stop := fun value => match spaceValues value with
          | [color] => if colorValueCore fuel color then some (none : Option Value) else none
          | [color, amount] =>
              if colorValueCore fuel color && percentage amount then some (some amount)
              else if percentage color && colorValueCore fuel amount then some (some color)
              else none
          | _ => none
        match values with
        | [method, left, right] =>
            let interpolation := match spaceValues method with
              | .ident keyword :: space => keyword.toLower == "in" && colorSpace space
              | _ => false
            match stop left, stop right with
            | some left, some right => interpolation && !(match left, right with
                | some (.percentage left), some (.percentage right) => zero left && zero right
                | _, _ => false)
            | _, _ => false
        | _ => false
      else false
    | _ => false

private def colorValue (value : Value) : Bool := colorValueCore 256 value

private def independentValueCore (fuel : Nat) (value : Value) : Bool :=
  match fuel with
  | 0 => false
  | fuel + 1 => match value with
      | .dimension _ unit =>
          unitIn unit ["px", "cm", "mm", "q", "in", "pc", "pt", "deg", "grad", "rad", "turn",
            "s", "ms", "dpi", "dpcm", "dppx", "x"]
      | .customProperty _ _ => false
      | .function _ values | .space values | .comma values =>
          !values.isEmpty && values.all (independentValueCore fuel)
      | .brackets values => values.all (independentValueCore fuel)
      | .slash left right | .binary _ left right =>
          independentValueCore fuel left && independentValueCore fuel right
      | .group value => independentValueCore fuel value
      | _ => true

private def independentValue (value : Value) : Bool :=
  independentValueCore 256 value

private def transformFunctionValue : Value → Bool
  | .function name values =>
      let number := fun value => numberValue value || numericValue { percentage := 1 } value
      let angle := fun value => angleValue value || match value with
        | .number value => zero value | _ => false
      let oneOrTwo (check : Value → Bool) :=
        (values.length == 1 || values.length == 2) && values.all check
      match name.toLower with
      | "matrix" => values.length == 6 && values.all numberValue
      | "matrix3d" => values.length == 16 && values.all numberValue
      | "rotate" | "rotatex" | "rotatey" | "rotatez" | "skewx" | "skewy" =>
          values.length == 1 && values.all angle
      | "rotate3d" => match values with
          | [x, y, z, rotation] => [x, y, z].all numberValue && angle rotation
          | _ => false
      | "skew" => oneOrTwo angle
      | "scale" => oneOrTwo number
      | "scalex" | "scaley" | "scalez" => values.length == 1 && values.all number
      | "scale3d" => values.length == 3 && values.all number
      | "translate" => oneOrTwo (lengthValue · true)
      | "translatex" | "translatey" => values.length == 1 && values.all (lengthValue · true)
      | "translatez" => values.length == 1 && values.all lengthValue
      | "translate3d" => match values with
          | [x, y, z] => lengthValue x true && lengthValue y true && lengthValue z
          | _ => false
      | "perspective" => match values with
          | [.ident "none"] => true
          | [value] => lengthValue value && match value with
              | .dimension amount _ | .number amount => amount.nonnegative
              | _ => true
          | _ => false
      | _ => false
  | _ => false

private def positionValue (values : List Value) : Bool :=
  let coordinate := fun value => lengthValue value true
  let horizontal := fun value => identIn value ["left", "right"]
  let vertical := fun value => identIn value ["top", "bottom"]
  let center := fun value => identIn value ["center"]
  match values with
  | [value] => coordinate value || horizontal value || vertical value || center value
  | [x, y] =>
      ((coordinate x || horizontal x || center x) && (coordinate y || vertical y || center y)) ||
      (vertical x && (horizontal y || center y)) || (center x && horizontal y)
  | [x, middle, y] =>
      (horizontal x && coordinate middle && vertical y) ||
      (vertical x && coordinate middle && horizontal y) ||
      (horizontal x && vertical middle && coordinate y) ||
      (vertical x && horizontal middle && coordinate y)
  | [x, xOffset, y, yOffset] => coordinate xOffset && coordinate yOffset &&
      (horizontal x && vertical y || vertical x && horizontal y)
  | _ => false

private def radialSize (values : List Value) : Bool :=
  let shapes := values.filter fun value => identIn value ["circle", "ellipse"]
  let sizes := values.filter fun value => !identIn value ["circle", "ellipse"]
  if shapes.length > 1 then false
  else match sizes with
  | [] => true
  | [size] => identIn size ["closest-side", "farthest-side", "closest-corner", "farthest-corner"] ||
      (!(shapes.any fun shape => identIn shape ["ellipse"]) && lengthValue size)
  | [x, y] => !(shapes.any fun shape => identIn shape ["circle"]) &&
      lengthValue x true && lengthValue y true
  | _ => false

private def gradientPrelude (kind : String) (value : Value) : Bool :=
  let values := spaceValues value
  let geometry := values.takeWhile fun value => !identIn value ["in"]
  let interpolation := values.drop geometry.length
  let validInterpolation := interpolation.isEmpty || match interpolation with
    | _ :: values => colorSpace values
    | _ => false
  validInterpolation &&
    if kind == "linear" then
      match geometry with
      | [] => !interpolation.isEmpty
      | [angle] => angleValue angle
      | [.ident "to", side] => identIn side ["left", "right", "top", "bottom"]
      | [.ident "to", x, y] =>
          identIn x ["left", "right"] && identIn y ["top", "bottom"] ||
          identIn y ["left", "right"] && identIn x ["top", "bottom"]
      | _ => false
    else
      let before := geometry.takeWhile fun value => !identIn value ["at"]
      let position := geometry.drop before.length
      let validPosition := position.isEmpty || positionValue (position.drop 1)
      validPosition && if kind == "radial" then radialSize before
      else before.isEmpty || match before with
        | [.ident "from", angle] => angleValue angle
        | _ => false

private def gradientValue (kind : String) (values : List Value) : Bool :=
  let position := if kind == "conic" then
      fun value => angleValue value || percentageValue value
    else fun value => lengthValue value true
  let stop := fun value => match spaceValues value with
    | [color] => colorValue color
    | [color, point] => colorValue color && position point
    | [color, start, stop] => colorValue color && position start && position stop
    | _ => false
  let values := match values with
    | first :: rest => if stop first then values else if gradientPrelude kind first then rest else []
    | _ => []
  values.length >= 2 && (values.head?).any stop && (values.getLast?).any stop &&
    (values.filter stop).length >= 2 && (values.zip (values.drop 1)).all fun (left, right) =>
      (stop left || position left) && (stop right || position right) && (stop left || stop right)

private def imageValueCore (fuel : Nat) (value : Value) : Bool :=
  match fuel with
  | 0 => false
  | fuel + 1 => match value with
    | .url _ | .asset _ => true
    | .function name values =>
      let name := name.toLower
      if ["linear-gradient", "repeating-linear-gradient"].contains name then gradientValue "linear" values
      else if ["radial-gradient", "repeating-radial-gradient"].contains name then gradientValue "radial" values
      else if ["conic-gradient", "repeating-conic-gradient"].contains name then gradientValue "conic" values
      else if name == "image-set" then
        !values.isEmpty && values.all fun value => match spaceValues value with
          | image :: descriptors =>
            (imageValueCore fuel image || match image with | .string _ => true | _ => false) &&
            descriptors.length <= 2 &&
            (descriptors.filter fun value => numericValue { resolution := 1 } value).length <= 1 &&
            (descriptors.filter fun value => match value with | .function "type" _ => true | _ => false).length <= 1 &&
            descriptors.all fun value => numericValue { resolution := 1 } value || match value with
              | .function "type" [.string mime] => !mime.isEmpty
              | _ => false
          | _ => false
      else if name == "cross-fade" then
        !values.isEmpty && values.all fun value => match spaceValues value with
          | [image] => imageValueCore fuel image || colorValue image
          | [left, right] =>
              ((imageValueCore fuel left || colorValue left) && percentageValue right) ||
              ((imageValueCore fuel right || colorValue right) && percentageValue left)
          | _ => false
      else if name == "image" then
        match values with
        | [image] | [image, _] =>
          let source := match spaceValues image with
            | [source] => some source
            | [.ident direction, source] => if ["ltr", "rtl"].contains direction then some source else none
            | _ => none
          (values.length == 1 && colorValue image) ||
            ((source.any fun value => match value with | .url _ | .asset _ | .string _ => true | _ => false) &&
              (values.length == 1 || (values[1]?).any colorValue))
        | _ => false
      else false
    | _ => false

private def imageValue (value : Value) : Bool := imageValueCore 256 value && independentValue value

private def Term.accepts (term : Term) (value : Value) : Bool :=
  match term with
  | .keyword name => match value with
      | .ident value => value == name
      | _ => false
  | .type name => match name with
      | "color" => colorValue value
      | "length" => lengthValue value
      | "length-percentage" => lengthValue value true
      | "number" => numberValue value
      | "integer" => match value with
          | .number number => integral number
          | .function _ _ => numberValue value
          | _ => false
      | "percentage" => numericValue { percentage := 1 } value
      | "angle" => angleValue value
      | "time" => timeValue value
      | "resolution" => numericValue { resolution := 1 } value
      | "custom-ident" => match value with
          | .ident value => !reservedKeyword value
          | _ => false
      | "transform-function" => transformFunctionValue value
      | "transform-list" => match value with
          | .space values => !values.isEmpty && values.all transformFunctionValue
          | value => transformFunctionValue value
      | "image" => imageValue value
      | "url" => match value with | .url _ | .asset _ => true | _ => false
      | _ => false

private def Component.accepts (component : Component) (value : Value) : Bool :=
  match component.multiplier with
  | .single => component.term.accepts value
  | .oneOrMore => match value with
      | .space values => !values.isEmpty && values.all component.term.accepts
      | value => component.term.accepts value
  | .commaList => match value with
      | .comma values => !values.isEmpty && values.all component.term.accepts
      | value => component.term.accepts value

def acceptsInitial (grammar : PropertySyntax) (value : Value) : Bool :=
  match grammar with
  | .universal => true
  | .components values => values.any (fun component => component.accepts value)

end PropertySyntax

instance : Repr PropertySyntax where
  reprPrec grammar _ := repr grammar.render

structure RegisteredProperty where
  name : CustomPropertyName
  grammar : PropertySyntax
  inherits : Bool
  initialValue : Option Value := none

def RegisteredProperty.render (property : RegisteredProperty)
    (resolve : AssetResolver := noAssets) : Except String String := do
  let grammar ← property.grammar.render
  if grammar != "*" && property.initialValue.isNone then
    throw "Typed registered properties require an initial value"
  let initial ← match property.initialValue with
    | none => pure ""
    | some value =>
      unless property.grammar.acceptsInitial value do
        throw "The initial value does not match the registered property syntax"
      pure ("initial-value:" ++ (← value.render resolve) ++ ";")
  return "@property " ++ (← property.name.render) ++ "{syntax:" ++
    (← quoted grammar) ++ ";inherits:" ++
    (if property.inherits then "true" else "false") ++ ";" ++ initial ++ "}"

instance : Repr RegisteredProperty where
  reprPrec property _ := repr property.render

structure Keyframe where
  positions : List Decimal
  declarations : List Declaration
  deriving Repr

def Keyframe.from (declarations : List Declaration) : Keyframe := ⟨[0], declarations⟩
def Keyframe.to (declarations : List Declaration) : Keyframe := ⟨[100], declarations⟩

inductive FontDisplay where
  | auto | block | swap | fallback | optional
  deriving DecidableEq, Repr

def FontDisplay.render : FontDisplay → String
  | .auto => "auto" | .block => "block" | .swap => "swap"
  | .fallback => "fallback" | .optional => "optional"

inductive FontFormat where
  | woff | woff2 | truetype | opentype
  deriving DecidableEq, Repr

def FontFormat.render : FontFormat → String
  | .woff => "woff" | .woff2 => "woff2" | .truetype => "truetype" | .opentype => "opentype"

inductive FontSource where
  | local (name : String)
  | url (address : String) (format : Option FontFormat := none)
  | asset (id : AssetId) (format : Option FontFormat := none)
  deriving Repr

def FontSource.value : FontSource → Value
  | .local name => .function "local" [.string name]
  | .url address format => .space ([.url address] ++
      format.toList.map (fun value => .function "format" [.string value.render]))
  | .asset id format => .space ([.asset id] ++
      format.toList.map (fun value => .function "format" [.string value.render]))

structure FontFace where
  family : String
  sources : List FontSource
  display : FontDisplay := .swap
  weight : Option (Nat × Nat) := none
  italic : Bool := false
  deriving Repr

private def declarations (values : List Declaration) (resolve : AssetResolver) : Except String String := do
  return String.join (← values.mapM fun declaration => declaration.render resolve)

def FontFace.render (face : FontFace) (resolve : AssetResolver := noAssets) : Except String String := do
  if face.family.isEmpty then throw "Font families must not be empty"
  if face.sources.isEmpty then throw "Font faces require at least one source"
  let weight ← match face.weight with
    | none => pure ""
    | some (minimum, maximum) => do
        if minimum < 1 || maximum > 1000 || minimum > maximum then
          throw "Font weight ranges must lie between 1 and 1000 in increasing order"
        pure ("font-weight:" ++ toString minimum ++
          (if minimum == maximum then "" else " " ++ toString maximum) ++ ";")
  return "@font-face{font-family:" ++ (← quoted face.family) ++ ";src:" ++
    (← (Value.comma (face.sources.map FontSource.value)).render resolve) ++
    ";font-display:" ++ face.display.render ++ ";" ++ weight ++
    (if face.italic then "font-style:italic;" else "") ++ "}"

inductive PagePseudo where
  | first | left | right | blank
  deriving DecidableEq, Repr

def PagePseudo.render : PagePseudo → String
  | .first => ":first" | .left => ":left" | .right => ":right" | .blank => ":blank"

structure PageSelector where
  name : Option String := none
  pseudos : List PagePseudo := []
  deriving Repr

def PageSelector.render (selector : PageSelector) : Except String String := do
  let name ← match selector.name with
    | none => pure ""
    | some name => identifier name
  if name.isEmpty && selector.pseudos.isEmpty then throw "A page selector needs a name or pseudo-class"
  return name ++ String.join (selector.pseudos.map PagePseudo.render)

inductive PageMarginBox where
  | topLeftCorner | topLeft | topCenter | topRight | topRightCorner
  | rightTop | rightMiddle | rightBottom
  | bottomRightCorner | bottomRight | bottomCenter | bottomLeft | bottomLeftCorner
  | leftBottom | leftMiddle | leftTop
  deriving DecidableEq, Repr

def PageMarginBox.render : PageMarginBox → String
  | .topLeftCorner => "top-left-corner" | .topLeft => "top-left" | .topCenter => "top-center"
  | .topRight => "top-right" | .topRightCorner => "top-right-corner"
  | .rightTop => "right-top" | .rightMiddle => "right-middle" | .rightBottom => "right-bottom"
  | .bottomRightCorner => "bottom-right-corner" | .bottomRight => "bottom-right"
  | .bottomCenter => "bottom-center" | .bottomLeft => "bottom-left" | .bottomLeftCorner => "bottom-left-corner"
  | .leftBottom => "left-bottom" | .leftMiddle => "left-middle" | .leftTop => "left-top"

structure PageMargin where
  box : PageMarginBox
  declarations : List Declaration
  deriving Repr

inductive Rule where
  | style (selectors : List Selector) (declarations : List Declaration)
  | media (condition : MediaQuery) (rules : List Rule)
  | supports (condition : Supports) (rules : List Rule)
  | layer (name : String) (rules : List Rule)
  | layerOrder (names : List String)
  | keyframes (name : AnimationName) (frames : List Keyframe)
  | fontFace (face : FontFace)
  | container (name : Option String) (condition : ContainerCondition) (rules : List Rule)
  | scope (boundary : Scope) (rules : List Rule)
  | property (registration : RegisteredProperty)
  | startingStyle (rules : List Rule)
  | page (selectors : List PageSelector) (declarations : List Declaration) (margins : List PageMargin := [])
  | atRuleStatement (name : String) (prelude : List Value)
  | atRuleDeclarations (name : String) (prelude : List Value) (values : List Declaration)
  | atRuleRules (name : String) (prelude : List Value) (rules : List Rule)

abbrev Stylesheet := List Rule

def rule (selector : Selector) (declarations : List Declaration) : Rule :=
  .style [selector] declarations

private def layerName (name : String) : Except String String := do
  let parts := name.splitOn "."
  if parts.any (fun part => ["initial", "inherit", "unset", "revert", "revert-layer", "default"].contains part.toLower) then
    throw "Reserved layer name"
  return String.intercalate "." (← parts.mapM identifier)

private def containerName (name : String) : Except String String := do
  if ["none", "and", "not", "or", "normal", "default"].contains name.toLower then
    throw "Reserved container name"
  identifier name

private def atRulePrelude (values : List Value) (resolve : AssetResolver) : Except String String := do
  if values.isEmpty then return ""
  return " " ++ (← (Value.space values).render resolve)

def Rule.render (rule : Rule) (resolve : AssetResolver := noAssets) : Except String String := do
  match rule with
  | .style selectors values =>
      return (← Selector.list selectors) ++ "{" ++ (← declarations values resolve) ++ "}"
  | .media condition rules =>
      return "@media " ++ (← condition.render) ++ "{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
  | .supports condition rules =>
      return "@supports " ++ (← condition.render resolve) ++ "{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
  | .layer name rules =>
      return "@layer " ++ (← layerName name) ++ "{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
  | .layerOrder names =>
      if names.isEmpty then throw "Layer ordering requires at least one name"
      return "@layer " ++ String.intercalate "," (← names.mapM layerName) ++ ";"
  | .keyframes name frames =>
      let name ← name.render
      let frames ← frames.mapM fun frame => do
        if frame.positions.isEmpty || !frame.positions.all (fun value => value.isBetween 0 100) then
          throw "Keyframe positions must be nonempty and between 0 and 100 percent"
        if frame.declarations.any (·.important) then throw "Keyframes cannot contain !important"
        return String.intercalate "," (frame.positions.map fun value => value.render ++ "%") ++
          "{" ++ (← declarations frame.declarations resolve) ++ "}"
      return "@keyframes " ++ name ++ "{" ++ String.join frames ++ "}"
  | .fontFace face => face.render resolve
  | .container name condition rules =>
      let name ← name.mapM containerName
      return "@container" ++ (name.map (" " ++ ·)).getD "" ++ " " ++
        (← condition.render resolve) ++ "{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
  | .scope boundary rules =>
      return "@scope" ++ (← boundary.render) ++ "{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
  | .property registration => registration.render resolve
  | .startingStyle rules =>
      return "@starting-style{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
  | .page selectors values margins =>
      let selector ← if selectors.isEmpty then pure "" else
        pure (" " ++ String.intercalate "," (← selectors.mapM PageSelector.render))
      let marginRules ← margins.mapM fun margin => do
        return "@" ++ margin.box.render ++ "{" ++ (← declarations margin.declarations resolve) ++ "}"
      return "@page" ++ selector ++ "{" ++ (← declarations values resolve) ++ String.join marginRules ++ "}"
  | .atRuleStatement name prelude =>
      return "@" ++ (← identifier name) ++ (← atRulePrelude prelude resolve) ++ ";"
  | .atRuleDeclarations name prelude values =>
      return "@" ++ (← identifier name) ++ (← atRulePrelude prelude resolve) ++ "{" ++
        (← declarations values resolve) ++ "}"
  | .atRuleRules name prelude rules =>
      return "@" ++ (← identifier name) ++ (← atRulePrelude prelude resolve) ++ "{" ++
        String.join (← rules.mapM fun child => child.render resolve) ++ "}"
termination_by sizeOf rule

instance : Repr Rule where
  reprPrec value _ := repr (value.render (fun asset => pure asset.name))

def Stylesheet.render (sheet : Stylesheet) (resolve : AssetResolver := noAssets) : Except String String := do
  return String.intercalate "\n" (← sheet.mapM fun rule => rule.render resolve) ++ "\n"

def Stylesheet.validate (sheet : Stylesheet) : Except String Unit := do
  discard <| sheet.render (fun asset => pure asset.name)

def authoringVersion : String := "web-css-2"

end Web.Css
