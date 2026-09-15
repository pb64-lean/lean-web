import Css.Values

namespace Web.Css

structure Declaration where
  name : String
  value : Value
  important : Bool := false
  errors : List String := []
  deriving Repr

def Declaration.validate (declaration : Declaration) : Except String Unit := do
  if declaration.name.isEmpty then throw "CSS property names must not be empty"
  if !declaration.errors.isEmpty then
    throw (declaration.name ++ ": " ++ String.intercalate "; " declaration.errors)
  let _ ← identifier declaration.name
  declaration.value.validate

def Declaration.render (declaration : Declaration) (resolve : AssetResolver := noAssets) :
    Except String String := do
  declaration.validate
  let name ← identifier declaration.name
  let value ← declaration.value.render resolve
  return name ++ ":" ++ value ++ (if declaration.important then "!important" else "") ++ ";"

def important (declaration : Declaration) : Declaration :=
  { declaration with important := true }

structure Property (α : Type) where
  name : String
  encode : α → Value
  check : α → List String := fun _ => []

def Property.set (property : Property α) (value : α) : Declaration :=
  { name := property.name, value := property.encode value, errors := property.check value }

instance : CoeFun (Property α) (fun _ => α → Declaration) := ⟨Property.set⟩

inductive CssWide where
  | initial | inherit | unset | revert | revertLayer
  deriving DecidableEq, Repr

def CssWide.value : CssWide → Value
  | .initial => .ident "initial"
  | .inherit => .ident "inherit"
  | .unset => .ident "unset"
  | .revert => .ident "revert"
  | .revertLayer => .ident "revert-layer"

def cssWide (property : Property α) (value : CssWide) : Declaration :=
  { name := property.name, value := value.value }

def extension (name : String) (value : Value) : Declaration :=
  { name, value }

def customProperty [ToValue α] (name : CustomPropertyName) (value : α) : Declaration :=
  { name := name.name, value := toValue value,
    errors := match name.render with | .ok _ => [] | .error message => [message] }

private def property [ToValue α] (name : String) : Property α :=
  { name, encode := toValue }

private def checkedProperty [ToValue α] (name : String) (check : α → List String) : Property α :=
  { name, encode := toValue, check }

private def nonnegativeLiterals : Value → Bool
  | .number value | .dimension value _ | .percentage value => value.nonnegative
  | .space values | .comma values | .brackets values =>
      values.attach.all fun value => nonnegativeLiterals value.val
  | .function name values =>
      if ["repeat", "minmax", "fit-content"].contains name then
        values.attach.all fun value => nonnegativeLiterals value.val
      else true
  | .slash left right => nonnegativeLiterals left && nonnegativeLiterals right
  | _ => true
termination_by value => sizeOf value
decreasing_by
  all_goals simp_wf
  all_goals first
    | have h := List.sizeOf_lt_of_mem value.property; omega
    | omega

private def nonnegative [ToValue α] (value : α) : List String :=
  if nonnegativeLiterals (toValue value) then [] else ["Literal values must not be negative"]

private def nonnegativeProperty [ToValue α] (name : String) : Property α :=
  checkedProperty name nonnegative

structure Size where
  value : Value
  deriving Repr

instance : ToValue Size := ⟨Size.value⟩
instance : FromValue Size := ⟨Size.mk⟩
instance : Coe Length Size := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage Size := ⟨fun value => ⟨value.value⟩⟩
def Size.auto : Size := ⟨.ident "auto"⟩
def Size.minContent : Size := ⟨.ident "min-content"⟩
def Size.maxContent : Size := ⟨.ident "max-content"⟩
def Size.fitContent : Size := ⟨.ident "fit-content"⟩
def Size.none : Size := ⟨.ident "none"⟩
def Size.fit (value : LengthPercentage) : Size := ⟨.function "fit-content" [value.value]⟩

structure InsetValue where
  value : Value
  deriving Repr

instance : ToValue InsetValue := ⟨InsetValue.value⟩
instance : FromValue InsetValue := ⟨InsetValue.mk⟩
instance : Coe Length InsetValue := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage InsetValue := ⟨fun value => ⟨value.value⟩⟩
def InsetValue.auto : InsetValue := ⟨.ident "auto"⟩

inductive Edges (α : Type) where
  | one (all : α)
  | two (vertical horizontal : α)
  | three (top horizontal bottom : α)
  | four (top right bottom left : α)
  deriving Repr

def all (value : α) : Edges α := .one value

def axes (vertical horizontal : α) : Edges α := .two vertical horizontal

def sides (top horizontal bottom : α) : Edges α := .three top horizontal bottom

def edges (top right bottom left : α) : Edges α := .four top right bottom left

def Edges.values : Edges α → List α
  | .one value => [value]
  | .two vertical horizontal => [vertical, horizontal]
  | .three top horizontal bottom => [top, horizontal, bottom]
  | .four top right bottom left => [top, right, bottom, left]

instance [ToValue α] : ToValue (Edges α) := ⟨fun values => .space (values.values.map toValue)⟩
instance : Coe α (Edges α) := ⟨Edges.one⟩
instance : Coe Length (Edges LengthPercentage) := ⟨fun value => .one value⟩
instance : Coe Length (Edges InsetValue) := ⟨fun value => .one value⟩
instance : Coe LengthPercentage (Edges InsetValue) := ⟨fun value => .one value⟩

inductive Display where
  | none | contents | block | inline | inlineBlock | flowRoot | flex | inlineFlex | grid | inlineGrid | table | inlineTable | tableRowGroup | tableHeaderGroup | tableFooterGroup | tableRow | tableColumnGroup | tableColumn | tableCell | tableCaption | listItem
  deriving DecidableEq, Repr

def Display.value : Display → Value
  | .none => .ident "none"
  | .contents => .ident "contents"
  | .block => .ident "block"
  | .inline => .ident "inline"
  | .inlineBlock => .ident "inline-block"
  | .flowRoot => .ident "flow-root"
  | .flex => .ident "flex"
  | .inlineFlex => .ident "inline-flex"
  | .grid => .ident "grid"
  | .inlineGrid => .ident "inline-grid"
  | .table => .ident "table"
  | .inlineTable => .ident "inline-table"
  | .tableRowGroup => .ident "table-row-group"
  | .tableHeaderGroup => .ident "table-header-group"
  | .tableFooterGroup => .ident "table-footer-group"
  | .tableRow => .ident "table-row"
  | .tableColumnGroup => .ident "table-column-group"
  | .tableColumn => .ident "table-column"
  | .tableCell => .ident "table-cell"
  | .tableCaption => .ident "table-caption"
  | .listItem => .ident "list-item"

instance : ToValue Display := ⟨Display.value⟩

inductive Position where
  | static | relative | absolute | fixed | sticky
  deriving DecidableEq, Repr

def Position.value : Position → Value
  | .static => .ident "static"
  | .relative => .ident "relative"
  | .absolute => .ident "absolute"
  | .fixed => .ident "fixed"
  | .sticky => .ident "sticky"

instance : ToValue Position := ⟨Position.value⟩

inductive BoxSizing where
  | contentBox | borderBox
  deriving DecidableEq, Repr

def BoxSizing.value : BoxSizing → Value
  | .contentBox => .ident "content-box"
  | .borderBox => .ident "border-box"

instance : ToValue BoxSizing := ⟨BoxSizing.value⟩

inductive Visibility where
  | visible | hidden | collapse
  deriving DecidableEq, Repr

def Visibility.value : Visibility → Value
  | .visible => .ident "visible"
  | .hidden => .ident "hidden"
  | .collapse => .ident "collapse"

instance : ToValue Visibility := ⟨Visibility.value⟩

inductive Overflow where
  | visible | hidden | clip | scroll | auto
  deriving DecidableEq, Repr

def Overflow.value : Overflow → Value
  | .visible => .ident "visible"
  | .hidden => .ident "hidden"
  | .clip => .ident "clip"
  | .scroll => .ident "scroll"
  | .auto => .ident "auto"

instance : ToValue Overflow := ⟨Overflow.value⟩

inductive FlexDirection where
  | row | rowReverse | column | columnReverse
  deriving DecidableEq, Repr

def FlexDirection.value : FlexDirection → Value
  | .row => .ident "row"
  | .rowReverse => .ident "row-reverse"
  | .column => .ident "column"
  | .columnReverse => .ident "column-reverse"

instance : ToValue FlexDirection := ⟨FlexDirection.value⟩

inductive FlexWrap where
  | nowrap | wrap | wrapReverse
  deriving DecidableEq, Repr

def FlexWrap.value : FlexWrap → Value
  | .nowrap => .ident "nowrap"
  | .wrap => .ident "wrap"
  | .wrapReverse => .ident "wrap-reverse"

instance : ToValue FlexWrap := ⟨FlexWrap.value⟩

inductive Alignment where
  | normal | stretch | center | start | end | flexStart | flexEnd | selfStart | selfEnd | baseline | firstBaseline | lastBaseline | safeCenter | unsafeCenter
  deriving DecidableEq, Repr

def Alignment.value : Alignment → Value
  | .normal => .ident "normal"
  | .stretch => .ident "stretch"
  | .center => .ident "center"
  | .start => .ident "start"
  | .end => .ident "end"
  | .flexStart => .ident "flex-start"
  | .flexEnd => .ident "flex-end"
  | .selfStart => .ident "self-start"
  | .selfEnd => .ident "self-end"
  | .baseline => .ident "baseline"
  | .firstBaseline => .space [.ident "first", .ident "baseline"]
  | .lastBaseline => .space [.ident "last", .ident "baseline"]
  | .safeCenter => .space [.ident "safe", .ident "center"]
  | .unsafeCenter => .space [.ident "unsafe", .ident "center"]

instance : ToValue Alignment := ⟨Alignment.value⟩

inductive SelfAlignment where
  | auto | normal | stretch | center | start | end | flexStart | flexEnd | selfStart | selfEnd | baseline | firstBaseline | lastBaseline | safeCenter | unsafeCenter
  deriving DecidableEq, Repr

def SelfAlignment.value : SelfAlignment → Value
  | .auto => .ident "auto"
  | .normal => .ident "normal"
  | .stretch => .ident "stretch"
  | .center => .ident "center"
  | .start => .ident "start"
  | .end => .ident "end"
  | .flexStart => .ident "flex-start"
  | .flexEnd => .ident "flex-end"
  | .selfStart => .ident "self-start"
  | .selfEnd => .ident "self-end"
  | .baseline => .ident "baseline"
  | .firstBaseline => .space [.ident "first", .ident "baseline"]
  | .lastBaseline => .space [.ident "last", .ident "baseline"]
  | .safeCenter => .space [.ident "safe", .ident "center"]
  | .unsafeCenter => .space [.ident "unsafe", .ident "center"]

instance : ToValue SelfAlignment := ⟨SelfAlignment.value⟩

inductive Distribution where
  | normal | stretch | center | start | end | flexStart | flexEnd | spaceBetween | spaceAround | spaceEvenly | safeCenter | unsafeCenter
  deriving DecidableEq, Repr

def Distribution.value : Distribution → Value
  | .normal => .ident "normal"
  | .stretch => .ident "stretch"
  | .center => .ident "center"
  | .start => .ident "start"
  | .end => .ident "end"
  | .flexStart => .ident "flex-start"
  | .flexEnd => .ident "flex-end"
  | .spaceBetween => .ident "space-between"
  | .spaceAround => .ident "space-around"
  | .spaceEvenly => .ident "space-evenly"
  | .safeCenter => .space [.ident "safe", .ident "center"]
  | .unsafeCenter => .space [.ident "unsafe", .ident "center"]

instance : ToValue Distribution := ⟨Distribution.value⟩

inductive TextAlign where
  | start | end | left | right | center | justify | matchParent
  deriving DecidableEq, Repr

def TextAlign.value : TextAlign → Value
  | .start => .ident "start"
  | .end => .ident "end"
  | .left => .ident "left"
  | .right => .ident "right"
  | .center => .ident "center"
  | .justify => .ident "justify"
  | .matchParent => .ident "match-parent"

instance : ToValue TextAlign := ⟨TextAlign.value⟩

inductive Cursor where
  | auto | default | none | contextMenu | help | pointer | progress | wait | cell | crosshair | text | verticalText | alias | copy | move | noDrop | notAllowed | grab | grabbing | allScroll | colResize | rowResize | nsResize | ewResize | neswResize | nwseResize | zoomIn | zoomOut
  deriving DecidableEq, Repr

def Cursor.value : Cursor → Value
  | .auto => .ident "auto"
  | .default => .ident "default"
  | .none => .ident "none"
  | .contextMenu => .ident "context-menu"
  | .help => .ident "help"
  | .pointer => .ident "pointer"
  | .progress => .ident "progress"
  | .wait => .ident "wait"
  | .cell => .ident "cell"
  | .crosshair => .ident "crosshair"
  | .text => .ident "text"
  | .verticalText => .ident "vertical-text"
  | .alias => .ident "alias"
  | .copy => .ident "copy"
  | .move => .ident "move"
  | .noDrop => .ident "no-drop"
  | .notAllowed => .ident "not-allowed"
  | .grab => .ident "grab"
  | .grabbing => .ident "grabbing"
  | .allScroll => .ident "all-scroll"
  | .colResize => .ident "col-resize"
  | .rowResize => .ident "row-resize"
  | .nsResize => .ident "ns-resize"
  | .ewResize => .ident "ew-resize"
  | .neswResize => .ident "nesw-resize"
  | .nwseResize => .ident "nwse-resize"
  | .zoomIn => .ident "zoom-in"
  | .zoomOut => .ident "zoom-out"

instance : ToValue Cursor := ⟨Cursor.value⟩

inductive PointerEvents where
  | auto | none | all | fill | stroke | painted | visible | visibleFill | visibleStroke | visiblePainted | boundingBox
  deriving DecidableEq, Repr

def PointerEvents.value : PointerEvents → Value
  | .auto => .ident "auto"
  | .none => .ident "none"
  | .all => .ident "all"
  | .fill => .ident "fill"
  | .stroke => .ident "stroke"
  | .painted => .ident "painted"
  | .visible => .ident "visible"
  | .visibleFill => .ident "visibleFill"
  | .visibleStroke => .ident "visibleStroke"
  | .visiblePainted => .ident "visiblePainted"
  | .boundingBox => .ident "bounding-box"

instance : ToValue PointerEvents := ⟨PointerEvents.value⟩

inductive WhiteSpace where
  | normal | pre | nowrap | preWrap | preLine | breakSpaces
  deriving DecidableEq, Repr

def WhiteSpace.value : WhiteSpace → Value
  | .normal => .ident "normal"
  | .pre => .ident "pre"
  | .nowrap => .ident "nowrap"
  | .preWrap => .ident "pre-wrap"
  | .preLine => .ident "pre-line"
  | .breakSpaces => .ident "break-spaces"

instance : ToValue WhiteSpace := ⟨WhiteSpace.value⟩

inductive TextTransform where
  | none | capitalize | uppercase | lowercase | fullWidth | fullSizeKana
  deriving DecidableEq, Repr

def TextTransform.value : TextTransform → Value
  | .none => .ident "none"
  | .capitalize => .ident "capitalize"
  | .uppercase => .ident "uppercase"
  | .lowercase => .ident "lowercase"
  | .fullWidth => .ident "full-width"
  | .fullSizeKana => .ident "full-size-kana"

instance : ToValue TextTransform := ⟨TextTransform.value⟩

inductive FontSynthesis where
  | none | weight | style | smallCaps | position
  deriving DecidableEq, Repr

def FontSynthesis.value : FontSynthesis → Value
  | .none => .ident "none"
  | .weight => .ident "weight"
  | .style => .ident "style"
  | .smallCaps => .ident "small-caps"
  | .position => .ident "position"

instance : ToValue FontSynthesis := ⟨FontSynthesis.value⟩

inductive FontStyle where
  | normal | italic | oblique
  deriving DecidableEq, Repr

def FontStyle.value : FontStyle → Value
  | .normal => .ident "normal"
  | .italic => .ident "italic"
  | .oblique => .ident "oblique"

instance : ToValue FontStyle := ⟨FontStyle.value⟩

inductive ColorScheme where
  | normal | light | dark | lightDark | onlyLight | onlyDark
  deriving DecidableEq, Repr

def ColorScheme.value : ColorScheme → Value
  | .normal => .ident "normal"
  | .light => .ident "light"
  | .dark => .ident "dark"
  | .lightDark => .space [.ident "light", .ident "dark"]
  | .onlyLight => .space [.ident "only", .ident "light"]
  | .onlyDark => .space [.ident "only", .ident "dark"]

instance : ToValue ColorScheme := ⟨ColorScheme.value⟩

inductive Appearance where
  | none | auto | textfield | menulistButton
  deriving DecidableEq, Repr

def Appearance.value : Appearance → Value
  | .none => .ident "none"
  | .auto => .ident "auto"
  | .textfield => .ident "textfield"
  | .menulistButton => .ident "menulist-button"

instance : ToValue Appearance := ⟨Appearance.value⟩

inductive Resize where
  | none | both | horizontal | vertical | block | inline
  deriving DecidableEq, Repr

def Resize.value : Resize → Value
  | .none => .ident "none"
  | .both => .ident "both"
  | .horizontal => .ident "horizontal"
  | .vertical => .ident "vertical"
  | .block => .ident "block"
  | .inline => .ident "inline"

instance : ToValue Resize := ⟨Resize.value⟩

inductive TableLayout where
  | auto | fixed
  deriving DecidableEq, Repr

def TableLayout.value : TableLayout → Value
  | .auto => .ident "auto"
  | .fixed => .ident "fixed"

instance : ToValue TableLayout := ⟨TableLayout.value⟩

inductive BorderCollapse where
  | separate | collapse
  deriving DecidableEq, Repr

def BorderCollapse.value : BorderCollapse → Value
  | .separate => .ident "separate"
  | .collapse => .ident "collapse"

instance : ToValue BorderCollapse := ⟨BorderCollapse.value⟩

inductive BorderStyle where
  | none | hidden | dotted | dashed | solid | double | groove | ridge | inset | outset
  deriving DecidableEq, Repr

def BorderStyle.value : BorderStyle → Value
  | .none => .ident "none"
  | .hidden => .ident "hidden"
  | .dotted => .ident "dotted"
  | .dashed => .ident "dashed"
  | .solid => .ident "solid"
  | .double => .ident "double"
  | .groove => .ident "groove"
  | .ridge => .ident "ridge"
  | .inset => .ident "inset"
  | .outset => .ident "outset"

instance : ToValue BorderStyle := ⟨BorderStyle.value⟩

inductive TextDecorationLine where
  | none | underline | overline | lineThrough
  deriving DecidableEq, Repr

def TextDecorationLine.value : TextDecorationLine → Value
  | .none => .ident "none"
  | .underline => .ident "underline"
  | .overline => .ident "overline"
  | .lineThrough => .ident "line-through"

instance : ToValue TextDecorationLine := ⟨TextDecorationLine.value⟩

inductive TextDecorationStyle where
  | solid | double | dotted | dashed | wavy
  deriving DecidableEq, Repr

def TextDecorationStyle.value : TextDecorationStyle → Value
  | .solid => .ident "solid"
  | .double => .ident "double"
  | .dotted => .ident "dotted"
  | .dashed => .ident "dashed"
  | .wavy => .ident "wavy"

instance : ToValue TextDecorationStyle := ⟨TextDecorationStyle.value⟩

inductive TextOverflow where
  | clip | ellipsis
  deriving DecidableEq, Repr

def TextOverflow.value : TextOverflow → Value
  | .clip => .ident "clip"
  | .ellipsis => .ident "ellipsis"

instance : ToValue TextOverflow := ⟨TextOverflow.value⟩

inductive OverflowWrap where
  | normal | breakWord | anywhere
  deriving DecidableEq, Repr

def OverflowWrap.value : OverflowWrap → Value
  | .normal => .ident "normal"
  | .breakWord => .ident "break-word"
  | .anywhere => .ident "anywhere"

instance : ToValue OverflowWrap := ⟨OverflowWrap.value⟩

inductive WordBreak where
  | normal | breakAll | keepAll | breakWord
  deriving DecidableEq, Repr

def WordBreak.value : WordBreak → Value
  | .normal => .ident "normal"
  | .breakAll => .ident "break-all"
  | .keepAll => .ident "keep-all"
  | .breakWord => .ident "break-word"

instance : ToValue WordBreak := ⟨WordBreak.value⟩

inductive ObjectFit where
  | fill | contain | cover | none | scaleDown
  deriving DecidableEq, Repr

def ObjectFit.value : ObjectFit → Value
  | .fill => .ident "fill"
  | .contain => .ident "contain"
  | .cover => .ident "cover"
  | .none => .ident "none"
  | .scaleDown => .ident "scale-down"

instance : ToValue ObjectFit := ⟨ObjectFit.value⟩

inductive UserSelect where
  | auto | text | none | all
  deriving DecidableEq, Repr

def UserSelect.value : UserSelect → Value
  | .auto => .ident "auto"
  | .text => .ident "text"
  | .none => .ident "none"
  | .all => .ident "all"

instance : ToValue UserSelect := ⟨UserSelect.value⟩

inductive Isolation where
  | auto | isolate
  deriving DecidableEq, Repr

def Isolation.value : Isolation → Value
  | .auto => .ident "auto"
  | .isolate => .ident "isolate"

instance : ToValue Isolation := ⟨Isolation.value⟩

inductive WritingMode where
  | horizontalTb | verticalRl | verticalLr | sidewaysRl | sidewaysLr
  deriving DecidableEq, Repr

def WritingMode.value : WritingMode → Value
  | .horizontalTb => .ident "horizontal-tb"
  | .verticalRl => .ident "vertical-rl"
  | .verticalLr => .ident "vertical-lr"
  | .sidewaysRl => .ident "sideways-rl"
  | .sidewaysLr => .ident "sideways-lr"

instance : ToValue WritingMode := ⟨WritingMode.value⟩

inductive Direction where
  | ltr | rtl
  deriving DecidableEq, Repr

def Direction.value : Direction → Value
  | .ltr => .ident "ltr"
  | .rtl => .ident "rtl"

instance : ToValue Direction := ⟨Direction.value⟩

inductive ListStyleType where
  | none | disc | circle | square | decimal | decimalLeadingZero | lowerRoman | upperRoman | lowerAlpha | upperAlpha
  deriving DecidableEq, Repr

def ListStyleType.value : ListStyleType → Value
  | .none => .ident "none"
  | .disc => .ident "disc"
  | .circle => .ident "circle"
  | .square => .ident "square"
  | .decimal => .ident "decimal"
  | .decimalLeadingZero => .ident "decimal-leading-zero"
  | .lowerRoman => .ident "lower-roman"
  | .upperRoman => .ident "upper-roman"
  | .lowerAlpha => .ident "lower-alpha"
  | .upperAlpha => .ident "upper-alpha"

instance : ToValue ListStyleType := ⟨ListStyleType.value⟩

inductive ListStylePosition where
  | inside | outside
  deriving DecidableEq, Repr

def ListStylePosition.value : ListStylePosition → Value
  | .inside => .ident "inside"
  | .outside => .ident "outside"

instance : ToValue ListStylePosition := ⟨ListStylePosition.value⟩

inductive ScrollBehavior where
  | auto | smooth
  deriving DecidableEq, Repr

def ScrollBehavior.value : ScrollBehavior → Value
  | .auto => .ident "auto"
  | .smooth => .ident "smooth"

instance : ToValue ScrollBehavior := ⟨ScrollBehavior.value⟩

inductive OverscrollBehavior where
  | auto | contain | none
  deriving DecidableEq, Repr

def OverscrollBehavior.value : OverscrollBehavior → Value
  | .auto => .ident "auto"
  | .contain => .ident "contain"
  | .none => .ident "none"

instance : ToValue OverscrollBehavior := ⟨OverscrollBehavior.value⟩

inductive GenericFamily where
  | serif | sansSerif | monospace | cursive | fantasy | systemUi | uiSerif | uiSansSerif | uiMonospace | uiRounded | emoji | math | fangsong
  deriving DecidableEq, Repr

def GenericFamily.value : GenericFamily → Value
  | .serif => .ident "serif"
  | .sansSerif => .ident "sans-serif"
  | .monospace => .ident "monospace"
  | .cursive => .ident "cursive"
  | .fantasy => .ident "fantasy"
  | .systemUi => .ident "system-ui"
  | .uiSerif => .ident "ui-serif"
  | .uiSansSerif => .ident "ui-sans-serif"
  | .uiMonospace => .ident "ui-monospace"
  | .uiRounded => .ident "ui-rounded"
  | .emoji => .ident "emoji"
  | .math => .ident "math"
  | .fangsong => .ident "fangsong"

instance : ToValue GenericFamily := ⟨GenericFamily.value⟩

inductive TimingKeyword where
  | linear | ease | easeIn | easeOut | easeInOut | stepStart | stepEnd
  deriving DecidableEq, Repr

def TimingKeyword.value : TimingKeyword → Value
  | .linear => .ident "linear"
  | .ease => .ident "ease"
  | .easeIn => .ident "ease-in"
  | .easeOut => .ident "ease-out"
  | .easeInOut => .ident "ease-in-out"
  | .stepStart => .ident "step-start"
  | .stepEnd => .ident "step-end"

instance : ToValue TimingKeyword := ⟨TimingKeyword.value⟩

inductive AnimationDirection where
  | normal | reverse | alternate | alternateReverse
  deriving DecidableEq, Repr

def AnimationDirection.value : AnimationDirection → Value
  | .normal => .ident "normal"
  | .reverse => .ident "reverse"
  | .alternate => .ident "alternate"
  | .alternateReverse => .ident "alternate-reverse"

instance : ToValue AnimationDirection := ⟨AnimationDirection.value⟩

inductive AnimationFillMode where
  | none | forwards | backwards | both
  deriving DecidableEq, Repr

def AnimationFillMode.value : AnimationFillMode → Value
  | .none => .ident "none"
  | .forwards => .ident "forwards"
  | .backwards => .ident "backwards"
  | .both => .ident "both"

instance : ToValue AnimationFillMode := ⟨AnimationFillMode.value⟩

inductive AnimationPlayState where
  | running | paused
  deriving DecidableEq, Repr

def AnimationPlayState.value : AnimationPlayState → Value
  | .running => .ident "running"
  | .paused => .ident "paused"

instance : ToValue AnimationPlayState := ⟨AnimationPlayState.value⟩

inductive BackgroundRepeat where
  | repeat | repeatX | repeatY | space | round | noRepeat
  deriving DecidableEq, Repr

def BackgroundRepeat.value : BackgroundRepeat → Value
  | .repeat => .ident "repeat"
  | .repeatX => .ident "repeat-x"
  | .repeatY => .ident "repeat-y"
  | .space => .ident "space"
  | .round => .ident "round"
  | .noRepeat => .ident "no-repeat"

instance : ToValue BackgroundRepeat := ⟨BackgroundRepeat.value⟩

inductive BackgroundAttachment where
  | scroll | fixed | local
  deriving DecidableEq, Repr

def BackgroundAttachment.value : BackgroundAttachment → Value
  | .scroll => .ident "scroll"
  | .fixed => .ident "fixed"
  | .local => .ident "local"

instance : ToValue BackgroundAttachment := ⟨BackgroundAttachment.value⟩

inductive BackgroundBox where
  | borderBox | paddingBox | contentBox
  deriving DecidableEq, Repr

def BackgroundBox.value : BackgroundBox → Value
  | .borderBox => .ident "border-box"
  | .paddingBox => .ident "padding-box"
  | .contentBox => .ident "content-box"

instance : ToValue BackgroundBox := ⟨BackgroundBox.value⟩

inductive BlendMode where
  | normal | multiply | screen | overlay | darken | lighten | colorDodge | colorBurn | hardLight | softLight | difference | exclusion | hue | saturation | color | luminosity
  deriving DecidableEq, Repr

def BlendMode.value : BlendMode → Value
  | .normal => .ident "normal"
  | .multiply => .ident "multiply"
  | .screen => .ident "screen"
  | .overlay => .ident "overlay"
  | .darken => .ident "darken"
  | .lighten => .ident "lighten"
  | .colorDodge => .ident "color-dodge"
  | .colorBurn => .ident "color-burn"
  | .hardLight => .ident "hard-light"
  | .softLight => .ident "soft-light"
  | .difference => .ident "difference"
  | .exclusion => .ident "exclusion"
  | .hue => .ident "hue"
  | .saturation => .ident "saturation"
  | .color => .ident "color"
  | .luminosity => .ident "luminosity"

instance : ToValue BlendMode := ⟨BlendMode.value⟩

inductive VerticalAlignKeyword where
  | baseline | sub | super | textTop | textBottom | middle | top | bottom
  deriving DecidableEq, Repr

def VerticalAlignKeyword.value : VerticalAlignKeyword → Value
  | .baseline => .ident "baseline"
  | .sub => .ident "sub"
  | .super => .ident "super"
  | .textTop => .ident "text-top"
  | .textBottom => .ident "text-bottom"
  | .middle => .ident "middle"
  | .top => .ident "top"
  | .bottom => .ident "bottom"

instance : ToValue VerticalAlignKeyword := ⟨VerticalAlignKeyword.value⟩

inductive ContentKeyword where
  | normal | none | openQuote | closeQuote | noOpenQuote | noCloseQuote
  deriving DecidableEq, Repr

def ContentKeyword.value : ContentKeyword → Value
  | .normal => .ident "normal"
  | .none => .ident "none"
  | .openQuote => .ident "open-quote"
  | .closeQuote => .ident "close-quote"
  | .noOpenQuote => .ident "no-open-quote"
  | .noCloseQuote => .ident "no-close-quote"

instance : ToValue ContentKeyword := ⟨ContentKeyword.value⟩

inductive Containment where
  | none | strict | content | size | inlineSize | layout | style | paint
  deriving DecidableEq, Repr

def Containment.value : Containment → Value
  | .none => .ident "none"
  | .strict => .ident "strict"
  | .content => .ident "content"
  | .size => .ident "size"
  | .inlineSize => .ident "inline-size"
  | .layout => .ident "layout"
  | .style => .ident "style"
  | .paint => .ident "paint"

instance : ToValue Containment := ⟨Containment.value⟩

structure FontWeight where
  value : Value
  deriving Repr

instance : ToValue FontWeight := ⟨FontWeight.value⟩
instance : FromValue FontWeight := ⟨FontWeight.mk⟩
instance (n : Nat) : OfNat FontWeight n := ⟨⟨.number ⟨Int.ofNat n, 0⟩⟩⟩
instance : Coe Number FontWeight := ⟨fun value => ⟨value.value⟩⟩
def FontWeight.normal : FontWeight := ⟨.ident "normal"⟩
def FontWeight.bold : FontWeight := ⟨.ident "bold"⟩
def FontWeight.bolder : FontWeight := ⟨.ident "bolder"⟩
def FontWeight.lighter : FontWeight := ⟨.ident "lighter"⟩

inductive FontFamily where
  | named (name : String)
  | generic (family : GenericFamily)
  deriving Repr

instance : ToValue FontFamily := ⟨fun family => match family with
  | .named name => .string name
  | .generic family => family.value⟩

structure LineHeight where
  value : Value
  deriving Repr

instance : ToValue LineHeight := ⟨LineHeight.value⟩
instance : FromValue LineHeight := ⟨LineHeight.mk⟩
instance : Coe Number LineHeight := ⟨fun value => ⟨value.value⟩⟩
instance : Coe Length LineHeight := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage LineHeight := ⟨fun value => ⟨value.value⟩⟩
instance (n : Nat) : OfNat LineHeight n := ⟨⟨.number ⟨Int.ofNat n, 0⟩⟩⟩
instance : OfScientific LineHeight := ⟨fun m s e => ⟨.number (OfScientific.ofScientific m s e)⟩⟩
def LineHeight.normal : LineHeight := ⟨.ident "normal"⟩

structure Font where
  families : Array FontFamily
  size : LengthPercentage
  lineHeight : LineHeight := .normal
  style : FontStyle := .normal
  weight : FontWeight := .normal
  deriving Repr

instance : ToValue Font := ⟨fun font => .space [toValue font.style, toValue font.weight,
  .slash font.size.value font.lineHeight.value,
  .comma (font.families.toList.map toValue)]⟩

structure BorderWidth where
  value : Value
  deriving Repr

instance : ToValue BorderWidth := ⟨BorderWidth.value⟩
instance : FromValue BorderWidth := ⟨BorderWidth.mk⟩
instance : Coe Length BorderWidth := ⟨fun value => ⟨value.value⟩⟩
def BorderWidth.thin : BorderWidth := ⟨.ident "thin"⟩
def BorderWidth.medium : BorderWidth := ⟨.ident "medium"⟩
def BorderWidth.thick : BorderWidth := ⟨.ident "thick"⟩

structure Border where
  width : BorderWidth := .medium
  style : BorderStyle := .none
  color : Color := currentColor
  deriving Repr

instance : ToValue Border := ⟨fun border => .space [border.width.value,
  border.style.value, border.color.value]⟩
def Border.none : Border := { width := px 0 }
def stroke (width : BorderWidth) (style : BorderStyle) (color : Color) : Border :=
  { width, style, color }

structure Radius where
  horizontal : Edges LengthPercentage
  vertical : Option (Edges LengthPercentage) := none
  deriving Repr

instance : ToValue Radius := ⟨fun radius => match radius.vertical with
  | none => toValue radius.horizontal
  | some vertical => .slash (toValue radius.horizontal) (toValue vertical)⟩
instance : Coe Length Radius := ⟨fun value => ⟨.one value, none⟩⟩
instance : Coe LengthPercentage Radius := ⟨fun value => ⟨.one value, none⟩⟩
instance : Coe (Edges LengthPercentage) Radius := ⟨fun value => ⟨value, none⟩⟩

structure Gap where
  value : Value
  deriving Repr

instance : ToValue Gap := ⟨Gap.value⟩
instance : FromValue Gap := ⟨Gap.mk⟩
instance : Coe Length Gap := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage Gap := ⟨fun value => ⟨value.value⟩⟩
def Gap.normal : Gap := ⟨.ident "normal"⟩
def Gap.axes (row column : LengthPercentage) : Gap := ⟨.space [row.value, column.value]⟩

structure Flex where
  value : Value
  deriving Repr

instance : ToValue Flex := ⟨Flex.value⟩
instance : FromValue Flex := ⟨Flex.mk⟩
instance : Coe Number Flex := ⟨fun value => ⟨value.value⟩⟩
instance (n : Nat) : OfNat Flex n := ⟨⟨.number ⟨Int.ofNat n, 0⟩⟩⟩
def Flex.auto : Flex := ⟨.ident "auto"⟩
def Flex.none : Flex := ⟨.ident "none"⟩
def Flex.basis (value : Size) : Flex := ⟨value.value⟩
def Flex.parts (grow shrink : Number) (basis : Size) : Flex :=
  ⟨.space [grow.value, shrink.value, basis.value]⟩

structure GridBound where
  value : Value
  deriving Repr

instance : ToValue GridBound := ⟨GridBound.value⟩
instance : FromValue GridBound := ⟨GridBound.mk⟩
instance : Coe Length GridBound := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage GridBound := ⟨fun value => ⟨value.value⟩⟩
def GridBound.auto : GridBound := ⟨.ident "auto"⟩
def GridBound.minContent : GridBound := ⟨.ident "min-content"⟩
def GridBound.maxContent : GridBound := ⟨.ident "max-content"⟩

structure GridBreadth where
  value : Value
  deriving Repr

instance : ToValue GridBreadth := ⟨GridBreadth.value⟩
instance : FromValue GridBreadth := ⟨GridBreadth.mk⟩
instance : Coe Length GridBreadth := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage GridBreadth := ⟨fun value => ⟨value.value⟩⟩
instance : Coe Fraction GridBreadth := ⟨fun value => ⟨value.value⟩⟩
instance : Coe GridBound GridBreadth := ⟨fun value => ⟨value.value⟩⟩
def GridBreadth.auto : GridBreadth := ⟨.ident "auto"⟩
def GridBreadth.minContent : GridBreadth := ⟨.ident "min-content"⟩
def GridBreadth.maxContent : GridBreadth := ⟨.ident "max-content"⟩

structure GridTrack where
  value : Value
  deriving Repr

instance : ToValue GridTrack := ⟨GridTrack.value⟩
instance : FromValue GridTrack := ⟨GridTrack.mk⟩
instance : Coe Length GridTrack := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage GridTrack := ⟨fun value => ⟨value.value⟩⟩
instance : Coe Fraction GridTrack := ⟨fun value => ⟨value.value⟩⟩
instance : Coe GridBound GridTrack := ⟨fun value => ⟨value.value⟩⟩
instance : Coe GridBreadth GridTrack := ⟨fun value => ⟨value.value⟩⟩
def GridTrack.auto : GridTrack := ⟨.ident "auto"⟩
def GridTrack.minContent : GridTrack := ⟨.ident "min-content"⟩
def GridTrack.maxContent : GridTrack := ⟨.ident "max-content"⟩
def minmax (minimum : GridBound) (maximum : GridBreadth) : GridTrack :=
  ⟨.function "minmax" [minimum.value, maximum.value]⟩
def fitTrack (limit : LengthPercentage) : GridTrack := ⟨.function "fit-content" [limit.value]⟩

structure Tracks where
  value : Value
  errors : List String := []
  deriving Repr

private def checkGridName (name : String) : List String :=
  if ["auto", "span", "initial", "inherit", "unset", "revert", "revert-layer", "default"].contains name.toLower then
    ["Reserved grid line name"]
  else []

instance : ToValue Tracks := ⟨Tracks.value⟩
instance : FromValue Tracks := ⟨fun value => ⟨value, []⟩⟩

def Tracks.lineNames (names : Array String) : Tracks :=
  ⟨.brackets (names.toList.map Value.ident), names.toList.flatMap checkGridName⟩

def Tracks.concat (parts : Array Tracks) : Tracks :=
  ⟨.space (parts.toList.map Tracks.value), parts.toList.flatMap Tracks.errors⟩

def Tracks.repeated (body : Tracks) (count : Nat) : Tracks :=
  ⟨.function "repeat" [.number ⟨Int.ofNat count, 0⟩, body.value],
    body.errors ++ if count == 0 then ["Track repetition count must be positive"] else []⟩

def tracks (values : Array GridTrack) : Tracks := ⟨.space (values.toList.map GridTrack.value), []⟩
def repeatTracks (count : Nat) (values : Array GridTrack) : Tracks :=
  (tracks values).repeated count
def autoFillTracks (minimum : LengthPercentage) (maximum : GridBreadth) : Tracks :=
  ⟨.function "repeat" [.ident "auto-fill", (minmax minimum maximum).value], []⟩
def autoFitTracks (minimum : LengthPercentage) (maximum : GridBreadth) : Tracks :=
  ⟨.function "repeat" [.ident "auto-fit", (minmax minimum maximum).value], []⟩
def Tracks.none : Tracks := ⟨.ident "none", []⟩
def Tracks.subgrid : Tracks := ⟨.ident "subgrid", []⟩

structure Shadow where
  x : Length
  y : Length
  blur : Length := px 0
  spread : Length := px 0
  color : Color := currentColor
  inset : Bool := false
  deriving Repr

instance : ToValue Shadow := ⟨fun shadow => .space (
  (if shadow.inset then [Value.ident "inset"] else []) ++
  [shadow.x.value, shadow.y.value, shadow.blur.value, shadow.spread.value, shadow.color.value])⟩
def shadow (x y blur spread : Length) (color : Color) (inset : Bool := false) : Shadow :=
  { x, y, blur, spread, color, inset }

inductive Transform where
  | translate (x y : LengthPercentage)
  | translateX (value : LengthPercentage)
  | translateY (value : LengthPercentage)
  | translateZ (value : Length)
  | translate3d (x y : LengthPercentage) (z : Length)
  | scale (x y : Number)
  | scaleX (value : Number)
  | scaleY (value : Number)
  | rotate (angle : Angle)
  | rotateX (angle : Angle)
  | rotateY (angle : Angle)
  | rotateZ (angle : Angle)
  | skew (x y : Angle)
  | skewX (angle : Angle)
  | skewY (angle : Angle)
  | perspective (distance : Length)
  | matrix (a b c d e f : Number)
  deriving Repr

def Transform.value : Transform → Value
  | .translate x y => .function "translate" [x.value, y.value]
  | .translateX value => .function "translateX" [value.value]
  | .translateY value => .function "translateY" [value.value]
  | .translateZ value => .function "translateZ" [value.value]
  | .translate3d x y z => .function "translate3d" [x.value, y.value, z.value]
  | .scale x y => .function "scale" [x.value, y.value]
  | .scaleX value => .function "scaleX" [value.value]
  | .scaleY value => .function "scaleY" [value.value]
  | .rotate angle => .function "rotate" [angle.value]
  | .rotateX angle => .function "rotateX" [angle.value]
  | .rotateY angle => .function "rotateY" [angle.value]
  | .rotateZ angle => .function "rotateZ" [angle.value]
  | .skew x y => .function "skew" [x.value, y.value]
  | .skewX angle => .function "skewX" [angle.value]
  | .skewY angle => .function "skewY" [angle.value]
  | .perspective distance => .function "perspective" [distance.value]
  | .matrix a b c d e f => .function "matrix" [a.value, b.value, c.value, d.value, e.value, f.value]

instance : ToValue Transform := ⟨Transform.value⟩

inductive Filter where
  | blur (radius : Length)
  | brightness (amount : Number)
  | contrast (amount : Number)
  | grayscale (amount : Number)
  | hueRotate (angle : Angle)
  | invert (amount : Number)
  | opacity (amount : Number)
  | saturate (amount : Number)
  | sepia (amount : Number)
  | dropShadow (x y blur : Length) (color : Color)
  | url (url : String)
  deriving Repr

def Filter.value : Filter → Value
  | .blur radius => .function "blur" [radius.value]
  | .brightness amount => .function "brightness" [amount.value]
  | .contrast amount => .function "contrast" [amount.value]
  | .grayscale amount => .function "grayscale" [amount.value]
  | .hueRotate angle => .function "hue-rotate" [angle.value]
  | .invert amount => .function "invert" [amount.value]
  | .opacity amount => .function "opacity" [amount.value]
  | .saturate amount => .function "saturate" [amount.value]
  | .sepia amount => .function "sepia" [amount.value]
  | .dropShadow x y radius tint => .function "drop-shadow" [.space [x.value, y.value, radius.value, tint.value]]
  | .url address => .url address

instance : ToValue Filter := ⟨Filter.value⟩

inductive StepPosition where
  | start | «end» | jumpStart | jumpEnd | jumpNone | jumpBoth
  deriving DecidableEq, Repr

def StepPosition.value : StepPosition → Value
  | .start => .ident "start"
  | .«end» => .ident "end"
  | .jumpStart => .ident "jump-start"
  | .jumpEnd => .ident "jump-end"
  | .jumpNone => .ident "jump-none"
  | .jumpBoth => .ident "jump-both"

inductive TimingFunction where
  | keyword (value : TimingKeyword)
  | cubicBezier (x1 y1 x2 y2 : Decimal)
  | steps (count : Nat) (position : StepPosition := .jumpEnd)
  deriving Repr

def TimingFunction.linear : TimingFunction := .keyword .linear
def TimingFunction.ease : TimingFunction := .keyword .ease
def TimingFunction.easeIn : TimingFunction := .keyword .easeIn
def TimingFunction.easeOut : TimingFunction := .keyword .easeOut
def TimingFunction.easeInOut : TimingFunction := .keyword .easeInOut
def TimingFunction.stepStart : TimingFunction := .keyword .stepStart
def TimingFunction.stepEnd : TimingFunction := .keyword .stepEnd

instance : ToValue TimingFunction := ⟨fun timing => match timing with
  | .keyword value => value.value
  | .cubicBezier x1 y1 x2 y2 => .function "cubic-bezier" [.number x1, .number y1, .number x2, .number y2]
  | .steps count position => .function "steps" [.number ⟨Int.ofNat count, 0⟩,
      position.value]⟩

inductive IterationCount where
  | finite (count : Number)
  | infinite
  deriving Repr

instance : ToValue IterationCount := ⟨fun count => match count with
  | .finite count => count.value
  | .infinite => .ident "infinite"⟩
instance (n : Nat) : OfNat IterationCount n := ⟨.finite (OfNat.ofNat n)⟩

structure Animation where
  name : AnimationName
  duration : Time := seconds 0
  timing : TimingFunction := .ease
  delay : Time := seconds 0
  iterationCount : IterationCount := .finite 1
  direction : AnimationDirection := .normal
  fillMode : AnimationFillMode := .none
  playState : AnimationPlayState := .running
  deriving Repr

instance : ToValue Animation := ⟨fun animation => .space [animation.duration.value,
  toValue animation.timing, animation.delay.value, toValue animation.iterationCount,
  animation.direction.value, animation.fillMode.value, animation.playState.value,
  .ident animation.name.name]⟩

structure Transition where
  property : String := "all"
  duration : Time := seconds 0
  timing : TimingFunction := .ease
  delay : Time := seconds 0
  deriving Repr

instance : ToValue Transition := ⟨fun transition => .space [.ident transition.property,
  transition.duration.value, toValue transition.timing, transition.delay.value]⟩

structure Content where
  value : Value
  deriving Repr

instance : ToValue Content := ⟨Content.value⟩
instance : FromValue Content := ⟨Content.mk⟩
instance : Coe String Content := ⟨fun value => ⟨.string value⟩⟩
def Content.none : Content := ⟨.ident "none"⟩
def Content.normal : Content := ⟨.ident "normal"⟩
def Content.attribute (name : String) : Content := ⟨.function "attr" [.ident name]⟩
def Content.keyword (value : ContentKeyword) : Content := ⟨value.value⟩

structure TextDecoration where
  line : TextDecorationLine := .none
  style : TextDecorationStyle := .solid
  color : Color := currentColor
  deriving Repr

instance : ToValue TextDecoration := ⟨fun decoration => .space ([decoration.line.value] ++
  (if decoration.style == .solid then [] else [decoration.style.value]) ++
  (match decoration.color.value with
   | .ident name => if name.toLower == "currentcolor" then [] else [.ident name]
   | color => [color]))⟩
def TextDecoration.none : TextDecoration := {}
def TextDecoration.underline : TextDecoration := { line := .underline }
def TextDecoration.overline : TextDecoration := { line := .overline }
def TextDecoration.lineThrough : TextDecoration := { line := .lineThrough }

structure Clip where
  value : Value
  deriving Repr

instance : ToValue Clip := ⟨Clip.value⟩
instance : FromValue Clip := ⟨Clip.mk⟩
def Clip.auto : Clip := ⟨.ident "auto"⟩
def clipRect (top right bottom left : InsetValue) : Clip :=
  ⟨.function "rect" [top.value, right.value, bottom.value, left.value]⟩

structure VerticalAlign where
  value : Value
  deriving Repr

instance : ToValue VerticalAlign := ⟨VerticalAlign.value⟩
instance : FromValue VerticalAlign := ⟨VerticalAlign.mk⟩
instance : Coe Length VerticalAlign := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage VerticalAlign := ⟨fun value => ⟨value.value⟩⟩
instance : Coe VerticalAlignKeyword VerticalAlign := ⟨fun value => ⟨value.value⟩⟩
def VerticalAlign.baseline : VerticalAlign := ⟨.ident "baseline"⟩
def VerticalAlign.middle : VerticalAlign := ⟨.ident "middle"⟩
def VerticalAlign.top : VerticalAlign := ⟨.ident "top"⟩
def VerticalAlign.bottom : VerticalAlign := ⟨.ident "bottom"⟩

private def keywordList [ToValue α] (values : Array α) : Value :=
  if values.isEmpty then .ident "none" else .space (values.toList.map toValue)

private def commaList [ToValue α] (values : Array α) : Value :=
  if values.isEmpty then .ident "none" else .comma (values.toList.map toValue)

private def listProperty [ToValue α] (name : String) : Property (Array α) :=
  { name, encode := keywordList }

private def commaProperty [ToValue α] (name : String) : Property (Array α) :=
  { name, encode := commaList }

private def checkTiming : TimingFunction → List String
  | .keyword _ => []
  | .cubicBezier x1 _ x2 _ =>
      if x1.unitInterval && x2.unitInterval then []
      else ["Cubic-bezier horizontal coordinates must be between 0 and 1"]
  | .steps count position =>
      if count == 0 then ["Step count must be positive"]
      else if position == .jumpNone && count < 2 then
        ["Steps with jump-none require at least two steps"]
      else []

private def checkAnimation (animation : Animation) : List String :=
  nonnegative animation.duration ++ nonnegative (toValue animation.iterationCount) ++
  checkTiming animation.timing ++
  match animation.name.render with | .ok _ => [] | .error message => [message]

private def checkTransition (transition : Transition) : List String :=
  nonnegative transition.duration ++ checkTiming transition.timing

private def checkFontWeight (weight : FontWeight) : List String :=
  match weight.value with
  | .number value =>
      let one := Int.ofNat (10 ^ value.scale)
      if value.coefficient ≥ one && value.coefficient ≤ 1000 * one then []
      else ["Font weight must be between 1 and 1000"]
  | _ => []

private def checkSizing (maximum : Bool) (size : Size) : List String :=
  nonnegative size ++ match size.value with
  | .ident "none" => if maximum then [] else ["Only maximum sizes accept none"]
  | .ident "auto" => if maximum then ["Maximum sizes do not accept auto"] else []
  | _ => []

structure Image where
  value : Value
  errors : List String := []
  deriving Repr

instance : ToValue Image := ⟨Image.value⟩
instance : FromValue Image := ⟨fun value => ⟨value, []⟩⟩
def Image.none : Image := ⟨.ident "none", []⟩
def Image.url (url : String) : Image := ⟨.url url, []⟩
def Image.asset (asset : AssetId) : Image := ⟨.asset asset, []⟩

structure ColorStop where
  color : Color
  position : Option LengthPercentage := none
  deriving Repr

instance : ToValue ColorStop := ⟨fun stop => match stop.position with
  | none => stop.color.value
  | some position => .space [stop.color.value, position.value]⟩
instance : Coe Color ColorStop := ⟨fun color => ⟨color, none⟩⟩

def linearGradient (angle : Angle) (stops : Array ColorStop) : Image :=
  ⟨.function "linear-gradient" (angle.value :: stops.toList.map toValue),
    if stops.size < 2 then ["Gradients require at least two color stops"] else []⟩

def repeatingLinearGradient (angle : Angle) (stops : Array ColorStop) : Image :=
  ⟨.function "repeating-linear-gradient" (angle.value :: stops.toList.map toValue),
    if stops.size < 2 then ["Gradients require at least two color stops"] else []⟩

structure Position2D where
  x : LengthPercentage
  y : LengthPercentage
  deriving Repr

instance : ToValue Position2D := ⟨fun position => .space [position.x.value, position.y.value]⟩
def Position2D.center : Position2D := ⟨percent 50, percent 50⟩
def Position2D.topLeft : Position2D := ⟨percent 0, percent 0⟩
def Position2D.topRight : Position2D := ⟨percent 100, percent 0⟩
def Position2D.bottomLeft : Position2D := ⟨percent 0, percent 100⟩
def Position2D.bottomRight : Position2D := ⟨percent 100, percent 100⟩

def radialGradient (center : Position2D) (stops : Array ColorStop) : Image :=
  ⟨.function "radial-gradient" (.space [.ident "circle", .ident "at", toValue center] ::
    stops.toList.map toValue),
    if stops.size < 2 then ["Gradients require at least two color stops"] else []⟩

structure BackgroundSize where
  value : Value
  deriving Repr

instance : ToValue BackgroundSize := ⟨BackgroundSize.value⟩
instance : FromValue BackgroundSize := ⟨BackgroundSize.mk⟩
def BackgroundSize.auto : BackgroundSize := ⟨.ident "auto"⟩
def BackgroundSize.cover : BackgroundSize := ⟨.ident "cover"⟩
def BackgroundSize.contain : BackgroundSize := ⟨.ident "contain"⟩
def BackgroundSize.axes (width height : InsetValue) : BackgroundSize :=
  ⟨.space [width.value, height.value]⟩

structure BackgroundLayer where
  image : Image := .none
  position : Position2D := .topLeft
  size : BackgroundSize := .auto
  repetition : BackgroundRepeat := .repeat
  attachment : BackgroundAttachment := .scroll
  origin : BackgroundBox := .paddingBox
  clip : BackgroundBox := .borderBox
  deriving Repr

instance : ToValue BackgroundLayer := ⟨fun layer => .space [layer.image.value,
  .slash (toValue layer.position) layer.size.value, layer.repetition.value,
  layer.attachment.value, layer.origin.value, layer.clip.value]⟩

structure Background where
  value : Value
  errors : List String := []
  deriving Repr

instance : ToValue Background := ⟨Background.value⟩
instance : FromValue Background := ⟨fun value => ⟨value, []⟩⟩
instance : Coe Color Background := ⟨fun value => ⟨value.value, []⟩⟩
instance : Coe Image Background := ⟨fun value => ⟨value.value, value.errors⟩⟩
def Background.none : Background := ⟨.ident "none", []⟩
def backgroundLayers (layers : Array BackgroundLayer) (color : Color := transparent) : Background :=
  match layers.toList.reverse with
  | [] => ⟨color.value, []⟩
  | last :: rest =>
      ⟨.comma ((rest.reverse.map toValue) ++ [.space [toValue last, color.value]]),
        layers.toList.flatMap fun layer => layer.image.errors ++ nonnegative layer.size⟩

structure StackLevel where
  value : Value
  deriving Repr

instance : ToValue StackLevel := ⟨StackLevel.value⟩
instance : FromValue StackLevel := ⟨StackLevel.mk⟩
instance : Coe Integer StackLevel := ⟨fun value => ⟨value.value⟩⟩
instance (n : Nat) : OfNat StackLevel n := ⟨⟨.number ⟨Int.ofNat n, 0⟩⟩⟩
def StackLevel.auto : StackLevel := ⟨.ident "auto"⟩

structure FontSize where
  value : Value
  deriving Repr

instance : ToValue FontSize := ⟨FontSize.value⟩
instance : FromValue FontSize := ⟨FontSize.mk⟩
instance : Coe Length FontSize := ⟨fun value => ⟨value.value⟩⟩
instance : Coe LengthPercentage FontSize := ⟨fun value => ⟨value.value⟩⟩
def FontSize.xxSmall : FontSize := ⟨.ident "xx-small"⟩
def FontSize.xSmall : FontSize := ⟨.ident "x-small"⟩
def FontSize.small : FontSize := ⟨.ident "small"⟩
def FontSize.medium : FontSize := ⟨.ident "medium"⟩
def FontSize.large : FontSize := ⟨.ident "large"⟩
def FontSize.xLarge : FontSize := ⟨.ident "x-large"⟩
def FontSize.xxLarge : FontSize := ⟨.ident "xx-large"⟩
def FontSize.smaller : FontSize := ⟨.ident "smaller"⟩
def FontSize.larger : FontSize := ⟨.ident "larger"⟩

structure Spacing where
  value : Value
  deriving Repr

instance : ToValue Spacing := ⟨Spacing.value⟩
instance : FromValue Spacing := ⟨Spacing.mk⟩
instance : Coe Length Spacing := ⟨fun value => ⟨value.value⟩⟩
def Spacing.normal : Spacing := ⟨.ident "normal"⟩

private def checkFilter : Filter → List String
  | .blur radius => nonnegative radius
  | .brightness value | .contrast value | .grayscale value | .invert value |
      .opacity value | .saturate value | .sepia value => nonnegative value
  | .dropShadow _ _ blur _ => nonnegative blur
  | _ => []

private def checkTransform : Transform → List String
  | .perspective distance => nonnegative distance
  | _ => []

def display : Property Display := property "display"
def position : Property Position := property "position"
def boxSizing : Property BoxSizing := property "box-sizing"
def visibility : Property Visibility := property "visibility"
def overflow : Property Overflow := property "overflow"
def overflowX : Property Overflow := property "overflow-x"
def overflowY : Property Overflow := property "overflow-y"
def flexDirection : Property FlexDirection := property "flex-direction"
def flexWrap : Property FlexWrap := property "flex-wrap"
def alignItems : Property Alignment := property "align-items"
def alignSelf : Property SelfAlignment := property "align-self"
def alignContent : Property Distribution := property "align-content"
def justifyItems : Property Alignment := property "justify-items"
def justifySelf : Property SelfAlignment := property "justify-self"
def justifyContent : Property Distribution := property "justify-content"
def placeItems : Property Alignment := property "place-items"
def placeSelf : Property SelfAlignment := property "place-self"
def placeContent : Property Distribution := property "place-content"
def textAlign : Property TextAlign := property "text-align"
def cursor : Property Cursor := property "cursor"
def pointerEvents : Property PointerEvents := property "pointer-events"
def whiteSpace : Property WhiteSpace := property "white-space"
def textTransform : Property TextTransform := property "text-transform"
def fontSynthesis : Property FontSynthesis := property "font-synthesis"
def fontStyle : Property FontStyle := property "font-style"
def colorScheme : Property ColorScheme := property "color-scheme"
def appearance : Property Appearance := property "appearance"
def resize : Property Resize := property "resize"
def tableLayout : Property TableLayout := property "table-layout"
def borderCollapse : Property BorderCollapse := property "border-collapse"
def textDecorationLine : Property TextDecorationLine := property "text-decoration-line"
def textDecorationStyle : Property TextDecorationStyle := property "text-decoration-style"
def textOverflow : Property TextOverflow := property "text-overflow"
def overflowWrap : Property OverflowWrap := property "overflow-wrap"
def wordBreak : Property WordBreak := property "word-break"
def objectFit : Property ObjectFit := property "object-fit"
def userSelect : Property UserSelect := property "user-select"
def isolation : Property Isolation := property "isolation"
def writingMode : Property WritingMode := property "writing-mode"
def direction : Property Direction := property "direction"
def listStyleType : Property ListStyleType := property "list-style-type"
def listStylePosition : Property ListStylePosition := property "list-style-position"
def scrollBehavior : Property ScrollBehavior := property "scroll-behavior"
def overscrollBehavior : Property OverscrollBehavior := property "overscroll-behavior"
def overscrollBehaviorX : Property OverscrollBehavior := property "overscroll-behavior-x"
def overscrollBehaviorY : Property OverscrollBehavior := property "overscroll-behavior-y"
def backgroundRepeat : Property BackgroundRepeat := property "background-repeat"
def backgroundAttachment : Property BackgroundAttachment := property "background-attachment"
def backgroundOrigin : Property BackgroundBox := property "background-origin"
def backgroundClip : Property BackgroundBox := property "background-clip"
def backgroundBlendMode : Property BlendMode := property "background-blend-mode"
def mixBlendMode : Property BlendMode := property "mix-blend-mode"
def contain : Property Containment := property "contain"

def color : Property Color := property "color"
def backgroundColor : Property Color := property "background-color"
def background : Property Background := checkedProperty "background" Background.errors
def backgroundImage : Property (Array Image) :=
  { name := "background-image", encode := commaList,
    check := fun images => images.toList.flatMap Image.errors }
def backgroundPosition : Property Position2D := property "background-position"
def backgroundSize : Property BackgroundSize := nonnegativeProperty "background-size"
def accentColor : Property Color := property "accent-color"
def caretColor : Property Color := property "caret-color"
def textDecorationColor : Property Color := property "text-decoration-color"
def outlineColor : Property Color := property "outline-color"
def fill : Property Color := property "fill"
def strokeColor : Property Color := property "stroke"

def fontWeight : Property FontWeight := checkedProperty "font-weight" checkFontWeight
def fontFamily : Property (Array FontFamily) :=
  { name := "font-family", encode := fun families => .comma (families.toList.map toValue) }
def fontSize : Property FontSize := nonnegativeProperty "font-size"
def lineHeight : Property LineHeight := nonnegativeProperty "line-height"
def font : Property Font := checkedProperty "font" fun font =>
  nonnegative font.size ++ nonnegative font.lineHeight ++ checkFontWeight font.weight
def letterSpacing : Property Spacing := property "letter-spacing"
def wordSpacing : Property Spacing := property "word-spacing"
def textDecoration : Property TextDecoration := property "text-decoration"
def textIndent : Property LengthPercentage := property "text-indent"
def verticalAlign : Property VerticalAlign := property "vertical-align"
def content : Property Content := property "content"
def clip : Property Clip := property "clip"
def zIndex : Property StackLevel := property "z-index"
def order : Property Integer := property "order"
def opacity : Property Number := checkedProperty "opacity" fun value =>
  match value.value with
  | .number number => if number.unitInterval then [] else ["Opacity must be between 0 and 1"]
  | _ => []

def flex : Property Flex := nonnegativeProperty "flex"
def flexGrow : Property Number := nonnegativeProperty "flex-grow"
def flexShrink : Property Number := nonnegativeProperty "flex-shrink"
def flexBasis : Property Size := checkedProperty "flex-basis" (checkSizing false)
def gap : Property Gap := nonnegativeProperty "gap"
def rowGap : Property Gap := checkedProperty "row-gap" fun value =>
  nonnegative value ++ match value.value with
  | .space values => if values.length > 1 then ["Row gap accepts one value"] else []
  | _ => []
def columnGap : Property Gap := checkedProperty "column-gap" fun value =>
  nonnegative value ++ match value.value with
  | .space values => if values.length > 1 then ["Column gap accepts one value"] else []
  | _ => []
def gridTemplateColumns : Property Tracks := checkedProperty "grid-template-columns" fun value =>
  value.errors ++ nonnegative value
def gridTemplateRows : Property Tracks := checkedProperty "grid-template-rows" fun value =>
  value.errors ++ nonnegative value
def gridAutoColumns : Property GridTrack := nonnegativeProperty "grid-auto-columns"
def gridAutoRows : Property GridTrack := nonnegativeProperty "grid-auto-rows"

def border : Property Border := checkedProperty "border" fun value => nonnegative value.width
def borderTop : Property Border := checkedProperty "border-top" fun value => nonnegative value.width
def borderRight : Property Border := checkedProperty "border-right" fun value => nonnegative value.width
def borderBottom : Property Border := checkedProperty "border-bottom" fun value => nonnegative value.width
def borderLeft : Property Border := checkedProperty "border-left" fun value => nonnegative value.width
def borderBlock : Property Border := checkedProperty "border-block" fun value => nonnegative value.width
def borderInline : Property Border := checkedProperty "border-inline" fun value => nonnegative value.width
def borderBlockStart : Property Border := checkedProperty "border-block-start" fun value => nonnegative value.width
def borderBlockEnd : Property Border := checkedProperty "border-block-end" fun value => nonnegative value.width
def borderInlineStart : Property Border := checkedProperty "border-inline-start" fun value => nonnegative value.width
def borderInlineEnd : Property Border := checkedProperty "border-inline-end" fun value => nonnegative value.width
def borderRadius : Property Radius := checkedProperty "border-radius" fun value =>
  nonnegative value.horizontal ++ (value.vertical.toList.flatMap nonnegative)
def borderSpacing : Property (Edges Length) := checkedProperty "border-spacing" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Border spacing accepts one or two lengths"] else []
def outline : Property Border := checkedProperty "outline" fun value =>
  nonnegative value.width ++ if value.style == .hidden then ["Outline style cannot be hidden"] else []
def outlineWidth : Property BorderWidth := nonnegativeProperty "outline-width"
def outlineStyle : Property BorderStyle := checkedProperty "outline-style" fun value =>
  if value == .hidden then ["Outline style cannot be hidden"] else []
def outlineOffset : Property Length := property "outline-offset"

def boxShadow : Property (Array Shadow) :=
  { name := "box-shadow", encode := commaList,
    check := fun values => values.toList.flatMap fun value => nonnegative value.blur }
def textShadow : Property (Array Shadow) :=
  { name := "text-shadow", encode := fun values => if values.isEmpty then .ident "none"
      else .comma (values.toList.map fun value => .space [value.x.value, value.y.value,
        value.blur.value, value.color.value]),
    check := fun values => values.toList.flatMap fun value => nonnegative value.blur ++
      (if value.inset then ["Text shadows do not accept inset"] else []) ++
      (match value.spread.value with
       | .dimension amount _ =>
           if amount.coefficient == 0 then [] else ["Text shadows do not accept spread"]
       | _ => ["Text shadows do not accept spread"]) }
def transform : Property (Array Transform) :=
  { name := "transform", encode := keywordList, check := fun values => values.toList.flatMap checkTransform }
def transformOrigin : Property Position2D := property "transform-origin"
def objectPosition : Property Position2D := property "object-position"
def filter : Property (Array Filter) :=
  { name := "filter", encode := keywordList, check := fun values => values.toList.flatMap checkFilter }
def backdropFilter : Property (Array Filter) :=
  { name := "backdrop-filter", encode := keywordList, check := fun values => values.toList.flatMap checkFilter }

def animation : Property (Array Animation) :=
  { name := "animation", encode := commaList, check := fun values => values.toList.flatMap checkAnimation }
def animationName : Property (Array AnimationName) :=
  { name := "animation-name", encode := fun values => if values.isEmpty then .ident "none"
      else .comma (values.toList.map fun name => .ident name.name),
    check := fun values => values.toList.flatMap fun name =>
      match name.render with | .ok _ => [] | .error message => [message] }
def animationDuration : Property Time := nonnegativeProperty "animation-duration"
def animationDelay : Property Time := property "animation-delay"
def animationTimingFunction : Property TimingFunction := checkedProperty "animation-timing-function" checkTiming
def animationIterationCount : Property IterationCount := checkedProperty "animation-iteration-count" nonnegative
def animationDirection : Property AnimationDirection := property "animation-direction"
def animationFillMode : Property AnimationFillMode := property "animation-fill-mode"
def animationPlayState : Property AnimationPlayState := property "animation-play-state"
def transition : Property (Array Transition) :=
  { name := "transition", encode := commaList, check := fun values => values.toList.flatMap checkTransition }
def transitionDuration : Property Time := nonnegativeProperty "transition-duration"
def transitionDelay : Property Time := property "transition-delay"
def transitionTimingFunction : Property TimingFunction := checkedProperty "transition-timing-function" checkTiming

def width : Property Size := checkedProperty "width" (checkSizing false)
def height : Property Size := checkedProperty "height" (checkSizing false)
def minWidth : Property Size := checkedProperty "min-width" (checkSizing false)
def minHeight : Property Size := checkedProperty "min-height" (checkSizing false)
def maxWidth : Property Size := checkedProperty "max-width" (checkSizing true)
def maxHeight : Property Size := checkedProperty "max-height" (checkSizing true)
def inlineSize : Property Size := checkedProperty "inline-size" (checkSizing false)
def blockSize : Property Size := checkedProperty "block-size" (checkSizing false)
def minInlineSize : Property Size := checkedProperty "min-inline-size" (checkSizing false)
def minBlockSize : Property Size := checkedProperty "min-block-size" (checkSizing false)
def maxInlineSize : Property Size := checkedProperty "max-inline-size" (checkSizing true)
def maxBlockSize : Property Size := checkedProperty "max-block-size" (checkSizing true)
def margin : Property (Edges InsetValue) := property "margin"
def marginTop : Property InsetValue := property "margin-top"
def marginRight : Property InsetValue := property "margin-right"
def marginBottom : Property InsetValue := property "margin-bottom"
def marginLeft : Property InsetValue := property "margin-left"
def marginBlockStart : Property InsetValue := property "margin-block-start"
def marginBlockEnd : Property InsetValue := property "margin-block-end"
def marginInlineStart : Property InsetValue := property "margin-inline-start"
def marginInlineEnd : Property InsetValue := property "margin-inline-end"
def marginBlock : Property (Edges InsetValue) := checkedProperty "margin-block" fun value =>
  if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def marginInline : Property (Edges InsetValue) := checkedProperty "margin-inline" fun value =>
  if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def padding : Property (Edges LengthPercentage) := nonnegativeProperty "padding"
def paddingTop : Property LengthPercentage := nonnegativeProperty "padding-top"
def paddingRight : Property LengthPercentage := nonnegativeProperty "padding-right"
def paddingBottom : Property LengthPercentage := nonnegativeProperty "padding-bottom"
def paddingLeft : Property LengthPercentage := nonnegativeProperty "padding-left"
def paddingBlockStart : Property LengthPercentage := nonnegativeProperty "padding-block-start"
def paddingBlockEnd : Property LengthPercentage := nonnegativeProperty "padding-block-end"
def paddingInlineStart : Property LengthPercentage := nonnegativeProperty "padding-inline-start"
def paddingInlineEnd : Property LengthPercentage := nonnegativeProperty "padding-inline-end"
def paddingBlock : Property (Edges LengthPercentage) := checkedProperty "padding-block" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def paddingInline : Property (Edges LengthPercentage) := checkedProperty "padding-inline" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def inset : Property (Edges InsetValue) := property "inset"
def insetTop : Property InsetValue := property "top"
def insetRight : Property InsetValue := property "right"
def insetBottom : Property InsetValue := property "bottom"
def insetLeft : Property InsetValue := property "left"
def insetBlockStart : Property InsetValue := property "inset-block-start"
def insetBlockEnd : Property InsetValue := property "inset-block-end"
def insetInlineStart : Property InsetValue := property "inset-inline-start"
def insetInlineEnd : Property InsetValue := property "inset-inline-end"
def insetBlock : Property (Edges InsetValue) := checkedProperty "inset-block" fun value =>
  if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def insetInline : Property (Edges InsetValue) := checkedProperty "inset-inline" fun value =>
  if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def scrollMargin : Property (Edges Length) := property "scroll-margin"
def scrollMarginTop : Property Length := property "scroll-margin-top"
def scrollMarginRight : Property Length := property "scroll-margin-right"
def scrollMarginBottom : Property Length := property "scroll-margin-bottom"
def scrollMarginLeft : Property Length := property "scroll-margin-left"
def scrollMarginBlockStart : Property Length := property "scroll-margin-block-start"
def scrollMarginBlockEnd : Property Length := property "scroll-margin-block-end"
def scrollMarginInlineStart : Property Length := property "scroll-margin-inline-start"
def scrollMarginInlineEnd : Property Length := property "scroll-margin-inline-end"
def scrollMarginBlock : Property (Edges Length) := checkedProperty "scroll-margin-block" fun value =>
  if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def scrollMarginInline : Property (Edges Length) := checkedProperty "scroll-margin-inline" fun value =>
  if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def scrollPadding : Property (Edges LengthPercentage) := nonnegativeProperty "scroll-padding"
def scrollPaddingTop : Property LengthPercentage := nonnegativeProperty "scroll-padding-top"
def scrollPaddingRight : Property LengthPercentage := nonnegativeProperty "scroll-padding-right"
def scrollPaddingBottom : Property LengthPercentage := nonnegativeProperty "scroll-padding-bottom"
def scrollPaddingLeft : Property LengthPercentage := nonnegativeProperty "scroll-padding-left"
def scrollPaddingBlockStart : Property LengthPercentage := nonnegativeProperty "scroll-padding-block-start"
def scrollPaddingBlockEnd : Property LengthPercentage := nonnegativeProperty "scroll-padding-block-end"
def scrollPaddingInlineStart : Property LengthPercentage := nonnegativeProperty "scroll-padding-inline-start"
def scrollPaddingInlineEnd : Property LengthPercentage := nonnegativeProperty "scroll-padding-inline-end"
def scrollPaddingBlock : Property (Edges LengthPercentage) := checkedProperty "scroll-padding-block" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def scrollPaddingInline : Property (Edges LengthPercentage) := checkedProperty "scroll-padding-inline" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Logical pairs accept one or two values"] else []
def top : Property InsetValue := property "top"
def right : Property InsetValue := property "right"
def bottom : Property InsetValue := property "bottom"
def left : Property InsetValue := property "left"
def borderColor : Property (Edges Color) := property "border-color"
def borderTopColor : Property Color := property "border-top-color"
def borderRightColor : Property Color := property "border-right-color"
def borderBottomColor : Property Color := property "border-bottom-color"
def borderLeftColor : Property Color := property "border-left-color"
def borderBlockStartColor : Property Color := property "border-block-start-color"
def borderBlockEndColor : Property Color := property "border-block-end-color"
def borderInlineStartColor : Property Color := property "border-inline-start-color"
def borderInlineEndColor : Property Color := property "border-inline-end-color"
def borderStyle : Property (Edges BorderStyle) := property "border-style"
def borderTopStyle : Property BorderStyle := property "border-top-style"
def borderRightStyle : Property BorderStyle := property "border-right-style"
def borderBottomStyle : Property BorderStyle := property "border-bottom-style"
def borderLeftStyle : Property BorderStyle := property "border-left-style"
def borderBlockStartStyle : Property BorderStyle := property "border-block-start-style"
def borderBlockEndStyle : Property BorderStyle := property "border-block-end-style"
def borderInlineStartStyle : Property BorderStyle := property "border-inline-start-style"
def borderInlineEndStyle : Property BorderStyle := property "border-inline-end-style"
def borderWidth : Property (Edges BorderWidth) := nonnegativeProperty "border-width"
def borderTopWidth : Property BorderWidth := nonnegativeProperty "border-top-width"
def borderRightWidth : Property BorderWidth := nonnegativeProperty "border-right-width"
def borderBottomWidth : Property BorderWidth := nonnegativeProperty "border-bottom-width"
def borderLeftWidth : Property BorderWidth := nonnegativeProperty "border-left-width"
def borderBlockStartWidth : Property BorderWidth := nonnegativeProperty "border-block-start-width"
def borderBlockEndWidth : Property BorderWidth := nonnegativeProperty "border-block-end-width"
def borderInlineStartWidth : Property BorderWidth := nonnegativeProperty "border-inline-start-width"
def borderInlineEndWidth : Property BorderWidth := nonnegativeProperty "border-inline-end-width"
def borderTopLeftRadius : Property (Edges LengthPercentage) := checkedProperty "border-top-left-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderTopRightRadius : Property (Edges LengthPercentage) := checkedProperty "border-top-right-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderBottomLeftRadius : Property (Edges LengthPercentage) := checkedProperty "border-bottom-left-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderBottomRightRadius : Property (Edges LengthPercentage) := checkedProperty "border-bottom-right-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderStartStartRadius : Property (Edges LengthPercentage) := checkedProperty "border-start-start-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderStartEndRadius : Property (Edges LengthPercentage) := checkedProperty "border-start-end-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderEndStartRadius : Property (Edges LengthPercentage) := checkedProperty "border-end-start-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []
def borderEndEndRadius : Property (Edges LengthPercentage) := checkedProperty "border-end-end-radius" fun value =>
  nonnegative value ++ if value.values.length > 2 then ["Corner radii accept one or two values"] else []


inductive GridAutoFlow where
  | row | column | rowDense | columnDense
  deriving DecidableEq, Repr

instance : ToValue GridAutoFlow := ⟨fun flow => match flow with
  | .row => .ident "row"
  | .column => .ident "column"
  | .rowDense => .space [.ident "row", .ident "dense"]
  | .columnDense => .space [.ident "column", .ident "dense"]⟩

inductive GridLine where
  | auto
  | index (index : Int)
  | named (name : String)
  | namedIndex (name : String) (index : Int)
  | span (count : Nat) (name : Option String := none)
  deriving Repr

instance (n : Nat) : OfNat GridLine n := ⟨.index (Int.ofNat n)⟩
instance : ToValue GridLine := ⟨fun line => match line with
  | .auto => .ident "auto"
  | .index index => .number ⟨index, 0⟩
  | .named name => .ident name
  | .namedIndex name index => .space [.ident name, .number ⟨index, 0⟩]
  | .span count name => .space ([.ident "span", .number ⟨Int.ofNat count, 0⟩] ++
      name.toList.map Value.ident)⟩

private def checkGridLine : GridLine → List String
  | .auto => []
  | .index index => if index == 0 then ["Grid line indices must be nonzero"] else []
  | .named name => checkGridName name
  | .namedIndex name index => checkGridName name ++
      if index == 0 then ["Grid line indices must be nonzero"] else []
  | .span count name => (if count == 0 then ["Grid spans must be positive"] else []) ++
      name.toList.flatMap checkGridName

structure GridPlacement where
  start : GridLine
  finish : Option GridLine := none
  deriving Repr

instance : Coe GridLine GridPlacement := ⟨fun line => ⟨line, none⟩⟩
instance (n : Nat) : OfNat GridPlacement n := ⟨⟨.index (Int.ofNat n), none⟩⟩
instance : ToValue GridPlacement := ⟨fun placement => match placement.finish with
  | none => toValue placement.start
  | some finish => .slash (toValue placement.start) (toValue finish)⟩

def GridPlacement.auto : GridPlacement := ⟨.auto, none⟩
def GridPlacement.between (start finish : GridLine) : GridPlacement := ⟨start, some finish⟩
def GridPlacement.span (count : Nat) : GridPlacement := ⟨.span count, none⟩

private def checkGridPlacement (placement : GridPlacement) : List String :=
  checkGridLine placement.start ++ placement.finish.toList.flatMap checkGridLine

def gridAutoFlow : Property GridAutoFlow := property "grid-auto-flow"
def gridRowStart : Property GridLine := checkedProperty "grid-row-start" checkGridLine
def gridRowEnd : Property GridLine := checkedProperty "grid-row-end" checkGridLine
def gridColumnStart : Property GridLine := checkedProperty "grid-column-start" checkGridLine
def gridColumnEnd : Property GridLine := checkedProperty "grid-column-end" checkGridLine
def gridRow : Property GridPlacement := checkedProperty "grid-row" checkGridPlacement
def gridColumn : Property GridPlacement := checkedProperty "grid-column" checkGridPlacement

inductive FloatMode where
  | none | left | right | inlineStart | inlineEnd
  deriving DecidableEq, Repr

instance : ToValue FloatMode := ⟨fun mode => match mode with
  | .none => .ident "none"
  | .left => .ident "left"
  | .right => .ident "right"
  | .inlineStart => .ident "inline-start"
  | .inlineEnd => .ident "inline-end"⟩

inductive ClearMode where
  | none | left | right | both | inlineStart | inlineEnd
  deriving DecidableEq, Repr

instance : ToValue ClearMode := ⟨fun mode => match mode with
  | .none => .ident "none"
  | .left => .ident "left"
  | .right => .ident "right"
  | .both => .ident "both"
  | .inlineStart => .ident "inline-start"
  | .inlineEnd => .ident "inline-end"⟩

def float : Property FloatMode := property "float"
def clear : Property ClearMode := property "clear"

end Web.Css
