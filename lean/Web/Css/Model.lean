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

inductive Rule where
  | style (selectors : List Selector) (declarations : List Declaration)
  | media (condition : MediaQuery) (rules : List Rule)
  | supports (condition : Supports) (rules : List Rule)
  | layer (name : String) (rules : List Rule)
  | layerOrder (names : List String)
  | keyframes (name : AnimationName) (frames : List Keyframe)
  | fontFace (face : FontFace)

abbrev Stylesheet := List Rule

def rule (selector : Selector) (declarations : List Declaration) : Rule :=
  .style [selector] declarations

private def layerName (name : String) : Except String String := do
  let parts := name.splitOn "."
  if parts.any (fun part => ["initial", "inherit", "unset", "revert", "revert-layer", "default"].contains part.toLower) then
    throw "Reserved layer name"
  return String.intercalate "." (← parts.mapM identifier)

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
termination_by sizeOf rule

instance : Repr Rule where
  reprPrec value _ := repr (value.render (fun asset => pure asset.name))

def Stylesheet.render (sheet : Stylesheet) (resolve : AssetResolver := noAssets) : Except String String := do
  return String.intercalate "\n" (← sheet.mapM fun rule => rule.render resolve) ++ "\n"

def Stylesheet.validate (sheet : Stylesheet) : Except String Unit := do
  discard <| sheet.render (fun asset => pure asset.name)

def authoringVersion : String := "web-css-1"

end Web.Css
