import IR.Model

namespace Web.IR

inductive Change (α : Type) : α → α → Type where
  | keep {value : α} : Change α value value
  | set {before : α} (after : α) : Change α before after

def Change.apply {before after : α} : Change α before after → α
  | .keep => before
  | .set value => value

def change [DecidableEq α] (before after : α) : Change α before after :=
  if same : before = after then same ▸ .keep else .set after

def eventChange (before after : List (Html.EventBinding Msg)) : Change _ before after :=
  match before, after with
  | [], [] => .keep
  | _, value => .set value

def childAt (children : List (Html.Tree Msg)) (index : Nat) : Html.Tree Msg :=
  children[index]?.getD (.fragment [])

def keyedChild (children : List (String × Html.Tree Msg)) (key : String) : Html.Tree Msg :=
  ((children.find? (·.1 == key)).map Prod.snd).getD (.fragment [])

mutual
  inductive Patch (Msg : Type) : Html.Tree Msg → Html.Tree Msg → Type where
    | keep {tree : Html.Tree Msg} : Patch Msg tree tree
    | replace {before : Html.Tree Msg} (after : Html.Tree Msg) : Patch Msg before after
    | text {before : String} (after : String) : Patch Msg (.text before) (.text after)
    | element {name : Html.ElementName} {beforeAttributes afterAttributes : List Html.Attribute}
        {beforeProperties afterProperties : List Html.Property}
        {beforeEvents afterEvents : List (Html.EventBinding Msg)}
        {beforeChildren afterChildren : List (Html.Tree Msg)}
        (attributes : Change _ beforeAttributes afterAttributes)
        (properties : Change _ beforeProperties afterProperties)
        (events : Change _ beforeEvents afterEvents)
        (children : ChildrenPatch Msg beforeChildren afterChildren) :
        Patch Msg (.element name beforeAttributes beforeProperties beforeEvents beforeChildren)
          (.element name afterAttributes afterProperties afterEvents afterChildren)
    | fragment {before after : List (Html.Tree Msg)} (children : ChildrenPatch Msg before after) :
        Patch Msg (.fragment before) (.fragment after)
    | branch {identity : String} {condition : Bool} {before after : Html.Tree Msg}
        (child : Patch Msg before after) : Patch Msg (.branch identity condition before) (.branch identity condition after)
    | keyed {identity : String} {before after : List (String × Html.Tree Msg)}
        (children : KeyedPatch Msg before after) : Patch Msg (.keyed identity before) (.keyed identity after)
    | component {boundary : Html.ComponentBoundary} {before after : Html.Tree Msg}
        (child : Patch Msg before after) : Patch Msg (.component boundary before) (.component boundary after)
    | control {beforeBinding : Html.ControlBinding Msg} (afterBinding : Html.ControlBinding Msg)
        {before after : Html.Tree Msg} (child : Patch Msg before after) :
        Patch Msg (.control beforeBinding before) (.control afterBinding after)
    | form {beforeBinding : Html.FormBinding Msg} (afterBinding : Html.FormBinding Msg)
        {before after : Html.Tree Msg} (child : Patch Msg before after) :
        Patch Msg (.form beforeBinding before) (.form afterBinding after)

  inductive ChildrenPatch (Msg : Type) : List (Html.Tree Msg) → List (Html.Tree Msg) → Type where
    | nil {before : List (Html.Tree Msg)} : ChildrenPatch Msg before []
    | cons {before : List (Html.Tree Msg)} {after : Html.Tree Msg} {rest : List (Html.Tree Msg)}
        (head : Patch Msg (childAt before 0) after)
        (tail : ChildrenPatch Msg before.tail rest) : ChildrenPatch Msg before (after :: rest)

  inductive KeyedPatch (Msg : Type) :
      List (String × Html.Tree Msg) → List (String × Html.Tree Msg) → Type where
    | nil {before : List (String × Html.Tree Msg)} : KeyedPatch Msg before []
    | aligned {key : String} {before after : Html.Tree Msg}
        {beforeRest afterRest : List (String × Html.Tree Msg)}
        (head : Patch Msg before after) (tail : KeyedPatch Msg beforeRest afterRest) :
        KeyedPatch Msg ((key, before) :: beforeRest) ((key, after) :: afterRest)
    | cons {before : List (String × Html.Tree Msg)} (key : String)
        {after : Html.Tree Msg} {rest : List (String × Html.Tree Msg)}
        (head : Patch Msg (keyedChild before key) after)
        (tail : KeyedPatch Msg before rest) : KeyedPatch Msg before ((key, after) :: rest)
end

mutual
  def Patch.apply {before after : Html.Tree Msg} (patch : Patch Msg before after) : Html.Tree Msg :=
    match patch with
    | .keep => before
    | .replace value => value
    | .text value => .text value
    | .element (name := name) attributes properties events children =>
      .element name attributes.apply properties.apply events.apply children.apply
    | .fragment children => .fragment children.apply
    | .branch (identity := identity) (condition := condition) child => .branch identity condition child.apply
    | .keyed (identity := identity) children => .keyed identity children.apply
    | .component (boundary := boundary) child => .component boundary child.apply
    | .control binding child => .control binding child.apply
    | .form binding child => .form binding child.apply

  def ChildrenPatch.apply {before after : List (Html.Tree Msg)}
      (patch : ChildrenPatch Msg before after) : List (Html.Tree Msg) :=
    match patch with
    | .nil => []
    | .cons head tail => head.apply :: tail.apply

  def KeyedPatch.apply {before after : List (String × Html.Tree Msg)}
      (patch : KeyedPatch Msg before after) : List (String × Html.Tree Msg) :=
    match patch with
    | .nil => []
    | .aligned (key := key) head tail => (key, head.apply) :: tail.apply
    | .cons key head tail => (key, head.apply) :: tail.apply
end

mutual
  def diffFuel (fuel : Nat) (before after : Html.Tree Msg) : Patch Msg before after :=
    match fuel with
    | 0 => .replace after
    | fuel + 1 =>
      match before, after with
      | .text old, .text value =>
        if same : old = value then same ▸ .keep else .text value
      | .element oldName oldAttributes oldProperties oldEvents oldChildren,
          .element name attributes properties events children =>
        if same : oldName = name then
          if name.localName == "input" && Html.inputKind oldAttributes oldProperties != Html.inputKind attributes properties then
            .replace (.element name attributes properties events children)
          else
            same ▸ .element (change oldAttributes attributes) (change oldProperties properties)
              (eventChange oldEvents events) (diffChildren fuel oldChildren children)
        else .replace (.element name attributes properties events children)
      | .fragment old, .fragment children => .fragment (diffChildren fuel old children)
      | .branch oldIdentity oldCondition old, .branch identity condition content =>
        if sameIdentity : oldIdentity = identity then
          if sameCondition : oldCondition = condition then
            sameIdentity ▸ sameCondition ▸ .branch (diffFuel fuel old content)
          else .replace (.branch identity condition content)
        else .replace (.branch identity condition content)
      | .keyed oldIdentity old, .keyed identity children =>
        if same : oldIdentity = identity then same ▸ .keyed (diffKeyed fuel old children)
        else .replace (.keyed identity children)
      | .component oldBoundary old, .component boundary content =>
        if same : oldBoundary = boundary then same ▸ .component (diffFuel fuel old content)
        else .replace (.component boundary content)
      | .control oldBinding old, .control binding content =>
        if oldBinding.identity == binding.identity then
          match diffFuel fuel old content with
          | .replace _ => .replace (.control binding content)
          | child => .control binding child
        else .replace (.control binding content)
      | .form oldBinding old, .form binding content =>
        if oldBinding.identity == binding.identity then .form binding (diffFuel fuel old content)
        else .replace (.form binding content)
      | _, value => .replace value
  termination_by (fuel, 2, 0)

  def diffChildren (fuel : Nat) (before after : List (Html.Tree Msg)) : ChildrenPatch Msg before after :=
    match after with
    | [] => .nil
    | next :: rest => .cons (diffFuel fuel (childAt before 0) next) (diffChildren fuel before.tail rest)
  termination_by (fuel + 1, 1, after.length)

  def diffKeyed (fuel : Nat) (before after : List (String × Html.Tree Msg)) : KeyedPatch Msg before after :=
    match after with
    | [] => .nil
    | (key, next) :: rest =>
      match before with
      | (oldKey, old) :: oldRest =>
        if same : oldKey = key then
          same ▸ .aligned (diffFuel fuel old next) (diffKeyed fuel oldRest rest)
        else .cons key (diffFuel fuel (keyedChild ((oldKey, old) :: oldRest) key) next)
          (diffKeyed fuel ((oldKey, old) :: oldRest) rest)
      | [] => .cons key (diffFuel fuel (keyedChild [] key) next) (diffKeyed fuel [] rest)
  termination_by (fuel + 1, 1, after.length)
end

def diff (before after : View Msg) (budget : Nat := 256) : Patch Msg before.interpret after.interpret :=
  diffFuel budget before.interpret after.interpret

structure SomePatch (Msg : Type) where
  before : Html.Tree Msg
  after : Html.Tree Msg
  patch : Patch Msg before after

def Patch.pack {before after : Html.Tree Msg} (patch : Patch Msg before after) : SomePatch Msg :=
  ⟨before, after, patch⟩

def ChildrenPatch.pack {before after : List (Html.Tree Msg)}
    (patch : ChildrenPatch Msg before after) : List (SomePatch Msg) :=
  match patch with
  | .nil => []
  | .cons head tail => head.pack :: tail.pack

def KeyedPatch.pack {before after : List (String × Html.Tree Msg)}
    (patch : KeyedPatch Msg before after) : List (String × SomePatch Msg) :=
  match patch with
  | .nil => []
  | .aligned (key := key) head tail => (key, head.pack) :: tail.pack
  | .cons key head tail => (key, head.pack) :: tail.pack

end Web.IR
