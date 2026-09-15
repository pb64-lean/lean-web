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

inductive PropertySyntax where
  | universal
  | type (name : String)
  | keyword (name : String)
  | oneOrMore (grammar : PropertySyntax)
  | commaList (grammar : PropertySyntax)
  | alternatives (syntaxes : List PropertySyntax)

def PropertySyntax.color : PropertySyntax := .type "color"
def PropertySyntax.length : PropertySyntax := .type "length"
def PropertySyntax.lengthPercentage : PropertySyntax := .type "length-percentage"
def PropertySyntax.number : PropertySyntax := .type "number"
def PropertySyntax.integer : PropertySyntax := .type "integer"
def PropertySyntax.percentage : PropertySyntax := .type "percentage"
def PropertySyntax.angle : PropertySyntax := .type "angle"
def PropertySyntax.time : PropertySyntax := .type "time"
def PropertySyntax.customIdent : PropertySyntax := .type "custom-ident"
def PropertySyntax.transformFunction : PropertySyntax := .type "transform-function"
def PropertySyntax.transformList : PropertySyntax := .type "transform-list"
def PropertySyntax.image : PropertySyntax := .type "image"
def PropertySyntax.url : PropertySyntax := .type "url"

private def PropertySyntax.renderWithin (grammar : PropertySyntax) (topLevel : Bool) : Except String String := do
  match grammar with
  | .universal =>
      if !topLevel then throw "The universal property syntax must stand alone"
      return "*"
  | .type name => return "<" ++ (← identifier name) ++ ">"
  | .keyword name => identifier name
  | .oneOrMore child => return (← child.renderWithin false) ++ "+"
  | .commaList child => return (← child.renderWithin false) ++ "#"
  | .alternatives children =>
      if children.length < 2 then throw "Property syntax alternatives require at least two choices"
      return String.intercalate " | " (← children.mapM fun child => child.renderWithin false)
termination_by sizeOf grammar

def PropertySyntax.render (grammar : PropertySyntax) : Except String String := grammar.renderWithin true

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
    | some value => pure ("initial-value:" ++ (← value.render resolve) ++ ";")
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
