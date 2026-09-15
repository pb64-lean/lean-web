import Css.Values

namespace Web.Css

inductive AttributeOperator where
  | equal | includes | dashMatch | prefix | suffix | substring
  deriving DecidableEq, Repr

inductive CaseSensitivity where
  | default | insensitive | sensitive
  deriving DecidableEq, Repr

structure Attribute where
  name : String
  matcher : Option (AttributeOperator × String) := none
  sensitivity : CaseSensitivity := .default
  deriving Repr

def Attribute.render (condition : Attribute) : Except String String := do
  let name ← identifier condition.name
  match condition.matcher with
  | none =>
      if condition.sensitivity != .default then throw "Attribute flags require a comparison"
      return "[" ++ name ++ "]"
  | some (operator, value) =>
      let operator := match operator with
        | .equal => "=" | .includes => "~=" | .dashMatch => "|="
        | .prefix => "^=" | .suffix => "$=" | .substring => "*="
      let suffix := match condition.sensitivity with
        | .default => "" | .insensitive => " i" | .sensitive => " s"
      return "[" ++ name ++ operator ++ (← quoted value) ++ suffix ++ "]"

inductive Combinator where
  | descendant | child | adjacent | sibling
  deriving DecidableEq, Repr

def Combinator.render : Combinator → String
  | .descendant => " " | .child => " > " | .adjacent => " + " | .sibling => " ~ "

inductive Selector where
  | universal
  | type (name : String)
  | className (name : ClassName)
  | id (name : Id)
  | attribute (condition : Attribute)
  | compound (selectors : List Selector)
  | descendant (left right : Selector)
  | child (left right : Selector)
  | adjacent (left right : Selector)
  | sibling (left right : Selector)
  | pseudo (name : String)
  | pseudoElement (name : String)
  | vendorPseudo (name : String)
  | vendorPseudoElement (name : String)
  | extensionPseudo (name : String)
  | extensionPseudoFunction (name : String) (arguments : List Value)
  | extensionPseudoSelectorFunction (name : String) (arguments : List Selector)
  | extensionPseudoElement (name : String)
  | extensionPseudoElementFunction (name : String) (arguments : List Value)
  | extensionPseudoElementSelectorFunction (name : String) (arguments : List Selector)
  | part (names : List String)
  | is (selectors : List Selector)
  | where_ (selectors : List Selector)
  | not (selectors : List Selector)
  | has (selectors : List Selector)
  | nthChild (a b : Int)
  | nthLastChild (a b : Int)
  | nthOfType (a b : Int)
  | nthLastOfType (a b : Int)
  | lang (language : String)
  | dir (rtl : Bool)
  | relative (combinator : Combinator) (selector : Selector)

private def pseudoClasses : List String :=
  ["active", "any-link", "autofill", "blank", "checked", "default", "defined", "disabled",
   "empty", "enabled", "first-child", "first-of-type", "focus", "focus-visible", "focus-within",
   "fullscreen", "hover", "in-range", "indeterminate", "invalid", "last-child", "last-of-type",
   "link", "modal", "only-child", "only-of-type", "optional", "out-of-range",
   "placeholder-shown", "read-only", "read-write", "required", "root", "scope", "target",
   "user-invalid", "user-valid", "valid", "visited"]

private def pseudoElements : List String :=
  ["after", "backdrop", "before", "file-selector-button", "first-letter", "first-line", "marker",
   "placeholder", "selection"]

private def nth (a b : Int) : String :=
  if a == 0 then toString b
  else
    let coefficient := if a == 1 then "" else if a == -1 then "-" else toString a
    coefficient ++ "n" ++ (if b == 0 then "" else if b > 0 then "+" ++ toString b else toString b)

private def simple : Selector → Bool
  | .descendant .. | .child .. | .adjacent .. | .sibling .. | .relative .. | .compound .. => false
  | _ => true

private def isType : Selector → Bool
  | .universal | .type .. => true
  | _ => false

private def isPseudoElement : Selector → Bool
  | .pseudoElement .. | .vendorPseudoElement .. | .extensionPseudoElement .. |
      .extensionPseudoElementFunction .. | .extensionPseudoElementSelectorFunction .. | .part .. => true
  | _ => false

private def containsPseudoElement : Selector → Bool
  | .pseudoElement .. | .vendorPseudoElement .. | .extensionPseudoElement .. |
      .extensionPseudoElementFunction .. | .extensionPseudoElementSelectorFunction .. | .part .. => true
  | .compound values | .is values | .where_ values | .not values | .has values =>
      (values.map containsPseudoElement).any id
  | .descendant left right | .child left right | .adjacent left right | .sibling left right =>
      containsPseudoElement left || containsPseudoElement right
  | .relative _ inner => containsPseudoElement inner
  | _ => false
termination_by selector => sizeOf selector

private def containsHas : Selector → Bool
  | .has .. => true
  | .compound values | .is values | .where_ values | .not values => (values.map containsHas).any id
  | .descendant left right | .child left right | .adjacent left right | .sibling left right =>
      containsHas left || containsHas right
  | .relative _ inner => containsHas inner
  | _ => false
termination_by selector => sizeOf selector

private def partState : Selector → Bool
  | .pseudo name => !["empty", "first-child", "first-of-type", "last-child", "last-of-type",
      "only-child", "only-of-type", "root", "scope"].contains name
  | .vendorPseudo _ | .extensionPseudo _ | .extensionPseudoFunction _ _ | .lang _ | .dir _ => true
  | .is values | .where_ values | .not values | .compound values =>
      !values.isEmpty && (values.map partState).all id
  | _ => false
termination_by selector => sizeOf selector

private def pseudoTail : List Selector → Bool
  | [] => true
  | .part _ :: rest =>
      rest.all partState || (!rest.isEmpty && rest.dropLast.all partState &&
        (rest.getLast?).any fun value => isPseudoElement value && match value with
          | .part _ => false | _ => true)
  | value :: rest => if isPseudoElement value then rest.isEmpty else pseudoTail rest

private def Selector.renderWithin (selector : Selector) (allowRelative : Bool) : Except String String := do
  match selector with
  | .universal => return "*"
  | .type name => identifier name
  | .className name =>
      name.validate
      return "." ++ (← identifier name.name)
  | .id name =>
      name.validate
      return "#" ++ (← identifier name.name)
  | .attribute condition => condition.render
  | .compound selectors =>
      if selectors.isEmpty || !selectors.all simple then
        throw "Compound selectors require one or more simple selectors"
      if (selectors.drop 1).any isType then throw "A type selector must be first in its compound"
      if !pseudoTail selectors then
        throw "Invalid selector after a pseudo-element"
      return String.join (← selectors.mapM fun child => child.renderWithin false)
  | .descendant left right =>
      if containsPseudoElement left then throw "Pseudo-elements must finish a complex selector"
      return (← left.renderWithin false) ++ " " ++ (← right.renderWithin false)
  | .child left right =>
      if containsPseudoElement left then throw "Pseudo-elements must finish a complex selector"
      return (← left.renderWithin false) ++ " > " ++ (← right.renderWithin false)
  | .adjacent left right =>
      if containsPseudoElement left then throw "Pseudo-elements must finish a complex selector"
      return (← left.renderWithin false) ++ " + " ++ (← right.renderWithin false)
  | .sibling left right =>
      if containsPseudoElement left then throw "Pseudo-elements must finish a complex selector"
      return (← left.renderWithin false) ++ " ~ " ++ (← right.renderWithin false)
  | .pseudo name =>
      if !pseudoClasses.contains name then throw ("Unsupported pseudo-class: " ++ name)
      return ":" ++ name
  | .pseudoElement name =>
      if !pseudoElements.contains name then throw ("Unsupported pseudo-element: " ++ name)
      return "::" ++ name
  | .vendorPseudo name =>
      if !name.startsWith "-" then throw "Vendor pseudo-classes must begin with a hyphen"
      return ":" ++ (← identifier name)
  | .vendorPseudoElement name =>
      if !name.startsWith "-" then throw "Vendor pseudo-elements must begin with a hyphen"
      return "::" ++ (← identifier name)
  | .extensionPseudo name => return ":" ++ (← identifier name)
  | .extensionPseudoFunction name arguments =>
      if arguments.isEmpty then throw "Extension pseudo-class functions require arguments"
      return ":" ++ (← identifier name) ++ "(" ++
        String.intercalate ", " (← arguments.mapM Value.render) ++ ")"
  | .extensionPseudoSelectorFunction name arguments =>
      if arguments.isEmpty then throw "Extension pseudo-class functions require arguments"
      if arguments.any containsPseudoElement then
        throw "Pseudo-elements are not accepted inside selector functions"
      return ":" ++ (← identifier name) ++ "(" ++
        String.intercalate ", " (← arguments.mapM fun child => child.renderWithin false) ++ ")"
  | .extensionPseudoElement name => return "::" ++ (← identifier name)
  | .extensionPseudoElementFunction name arguments =>
      if arguments.isEmpty then throw "Extension pseudo-element functions require arguments"
      return "::" ++ (← identifier name) ++ "(" ++
        String.intercalate ", " (← arguments.mapM Value.render) ++ ")"
  | .extensionPseudoElementSelectorFunction name arguments =>
      if arguments.isEmpty then throw "Extension pseudo-element functions require arguments"
      if arguments.any containsPseudoElement then
        throw "Pseudo-elements are not accepted inside selector functions"
      return "::" ++ (← identifier name) ++ "(" ++
        String.intercalate ", " (← arguments.mapM fun child => child.renderWithin false) ++ ")"
  | .part names =>
      if names.isEmpty then throw "::part requires at least one part name"
      return "::part(" ++ String.intercalate " " (← names.mapM identifier) ++ ")"
  | .is selectors | .where_ selectors | .not selectors | .has selectors =>
      if selectors.isEmpty then throw "Selector functions must not be empty"
      let (name, permitRelative) := match selector with
        | .is _ => ("is", false) | .where_ _ => ("where", false)
        | .not _ => ("not", false) | _ => ("has", true)
      if selectors.any containsPseudoElement then
        throw "Pseudo-elements are not accepted inside selector functions"
      if permitRelative && selectors.any containsHas then throw ":has must not be nested"
      let rendered ← selectors.mapM fun child => child.renderWithin permitRelative
      return ":" ++ name ++ "(" ++ String.intercalate ", " rendered ++ ")"
  | .nthChild a b => return ":nth-child(" ++ nth a b ++ ")"
  | .nthLastChild a b => return ":nth-last-child(" ++ nth a b ++ ")"
  | .nthOfType a b => return ":nth-of-type(" ++ nth a b ++ ")"
  | .nthLastOfType a b => return ":nth-last-of-type(" ++ nth a b ++ ")"
  | .lang language => return ":lang(" ++ (← quoted language) ++ ")"
  | .dir rtl => return if rtl then ":dir(rtl)" else ":dir(ltr)"
  | .relative combinator inner =>
      if !allowRelative then throw "Relative selectors are accepted only inside :has"
      return combinator.render ++ (← inner.renderWithin false)
termination_by sizeOf selector

def Selector.render (selector : Selector) : Except String String := selector.renderWithin false

instance : Repr Selector where
  reprPrec selector _ := repr selector.render

def ClassName.selector (name : ClassName) : Selector := .className name
def Id.selector (name : Id) : Selector := .id name

def Selector.list (selectors : List Selector) : Except String String := do
  if selectors.isEmpty then throw "Selector lists must not be empty"
  return String.intercalate ", " (← selectors.mapM Selector.render)

end Web.Css
