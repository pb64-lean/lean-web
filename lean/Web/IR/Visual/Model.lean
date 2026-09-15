import IR.Model
import Css.Model

namespace Web.IR.Visual

structure Pixel where
  x : Int
  y : Int
  deriving DecidableEq, Repr

structure Rect where
  left : Int
  top : Int
  width : Int
  height : Int
  deriving DecidableEq, Repr

def Rect.Contains (r : Rect) (p : Pixel) : Prop :=
  r.left ≤ p.x ∧ p.x < r.left + r.width ∧
  r.top ≤ p.y ∧ p.y < r.top + r.height

instance (r : Rect) (p : Pixel) : Decidable (r.Contains p) :=
  inferInstanceAs (Decidable (_ ∧ _ ∧ _ ∧ _))

def Rect.Encloses (outer inner : Rect) : Prop :=
  outer.left ≤ inner.left ∧ inner.left + inner.width ≤ outer.left + outer.width ∧
  outer.top ≤ inner.top ∧ inner.top + inner.height ≤ outer.top + outer.height

def Rect.Disjoint (left right : Rect) : Prop :=
  left.left + left.width ≤ right.left ∨ right.left + right.width ≤ left.left ∨
  left.top + left.height ≤ right.top ∨ right.top + right.height ≤ left.top

def Rect.intersect (left right : Rect) : Rect :=
  let x := max left.left right.left
  let y := max left.top right.top
  ⟨x, y, max 0 (min (left.left + left.width) (right.left + right.width) - x),
    max 0 (min (left.top + left.height) (right.top + right.height) - y)⟩

def Rect.below (upper : Rect) (gap height : Int) : Rect :=
  ⟨upper.left, upper.top + upper.height + gap, upper.width, height⟩

structure Viewport where
  width : Int
  height : Int
  deriving DecidableEq, Repr

def Viewport.bounds (v : Viewport) : Rect := ⟨0, 0, v.width, v.height⟩

structure Color where
  redChannel : Fin 256
  greenChannel : Fin 256
  blueChannel : Fin 256
  deriving DecidableEq, Repr

def Color.black : Color := ⟨0, 0, 0⟩
def Color.white : Color := ⟨255, 255, 255⟩
def Color.red : Color := ⟨255, 0, 0⟩

def Color.css (color : Color) : Css.Color :=
  Css.rgb color.redChannel.val color.greenChannel.val color.blueChannel.val

structure FixedButton (Msg : Type) where
  right : Int
  top : Int
  width : Int
  height : Int
  background : Color
  icon : Rect
  iconColor : Color
  label : String
  action : Msg

def FixedButton.box (b : FixedButton Msg) (v : Viewport) : Rect :=
  ⟨v.width - b.right - b.width, b.top, b.width, b.height⟩

def FixedButton.iconBox (b : FixedButton Msg) (v : Viewport) : Rect :=
  let outer := b.box v
  ⟨outer.left + b.icon.left, outer.top + b.icon.top, b.icon.width, b.icon.height⟩

private def attr (name value : String) : Html.Attribute :=
  .text ⟨none, name⟩ (some value)

private def Color.name (color : Color) : String :=
  String.intercalate "-" [toString color.redChannel.val, toString color.greenChannel.val,
    toString color.blueChannel.val]

def FixedButton.className (b : FixedButton Msg) : Css.ClassName :=
  .named ("web-fixed-button-" ++ String.intercalate "-" [
    toString b.right, toString b.top, toString b.width, toString b.height,
    b.background.name, toString b.icon.left, toString b.icon.top,
    toString b.icon.width, toString b.icon.height, b.iconColor.name])

private def pixels (value : Int) : Css.Length := Css.px ⟨value, 0⟩

open Css in

def FixedButton.stylesheet (b : FixedButton Msg) : Css.Stylesheet := [
  rule b.className.selector [
    extension "all" (.ident "initial"), appearance .none, display .block,
    position .fixed, zIndex 1, boxSizing .borderBox,
    border (stroke (px 0) .none transparent), padding (px 0), margin (px 0),
    borderRadius (px 0), outlineStyle .none, overflow .hidden,
    insetRight (pixels b.right), insetTop (pixels b.top),
    Css.width (pixels b.width), Css.height (pixels b.height), backgroundColor b.background.css],
  rule (.compound [b.className.selector, .pseudo "focus-visible"]) [
    outline (stroke (px 2) .solid black), outlineOffset (px 2),
    boxShadow #[shadow (px 0) (px 0) (px 0) (px 2) white]],
  rule (.child b.className.selector (.type "span")) [
    extension "all" (.ident "initial"), display .block, position .absolute,
    pointerEvents .none, insetLeft (pixels b.icon.left), insetTop (pixels b.icon.top),
    Css.width (pixels b.icon.width), Css.height (pixels b.icon.height), backgroundColor b.iconColor.css]]

def FixedButton.toView (b : FixedButton Msg) : IR.View Msg :=
  .element ⟨.html, "button"⟩
    [attr "type" "button", attr "aria-label" b.label, attr "class" b.className.name]
    [.disabled false]
    [{ eventType := .click, handle := fun _ => some b.action }]
    [.element ⟨.html, "span"⟩ [attr "aria-hidden" "true"] [] [] []]

structure Fill where
  rect : Rect
  clip : Rect
  color : Color

structure HitRegion (Msg : Type) where
  rect : Rect
  clip : Rect
  action : Msg

structure DisplayList (Msg : Type) where
  fills : List Fill
  hits : List (HitRegion Msg)

def DisplayList.append (below above : DisplayList Msg) : DisplayList Msg :=
  ⟨below.fills ++ above.fills, below.hits ++ above.hits⟩

def DisplayList.clipped (bounds : Rect) (display : DisplayList Msg) : DisplayList Msg :=
  ⟨display.fills.map (fun fill => { fill with clip := fill.clip.intersect bounds }),
    display.hits.map (fun hit => { hit with clip := hit.clip.intersect bounds })⟩

def DisplayList.Within (display : DisplayList Msg) (bounds : Rect) : Prop :=
  (∀ fill ∈ display.fills, ∀ p, fill.rect.Contains p → fill.clip.Contains p → bounds.Contains p) ∧
  (∀ hit ∈ display.hits, ∀ p, hit.rect.Contains p → hit.clip.Contains p → bounds.Contains p)

def FixedButton.display (b : FixedButton Msg) (v : Viewport) : DisplayList Msg :=
  { fills := [⟨b.box v, v.bounds, b.background⟩, ⟨b.iconBox v, b.box v, b.iconColor⟩]
    hits := [⟨b.box v, v.bounds, b.action⟩] }

structure Observation (Msg : Type) where
  pixel : Pixel → Option Color
  target : Pixel → Option Msg

def paintAt (p : Pixel) (old : Option Color) (f : Fill) : Option Color :=
  if f.rect.Contains p ∧ f.clip.Contains p then some f.color else old

def hitAt (p : Pixel) (old : Option Msg) (h : HitRegion Msg) : Option Msg :=
  if h.rect.Contains p ∧ h.clip.Contains p then some h.action else old

def render (v : Viewport) (d : DisplayList Msg) (below : Observation Msg) : Observation Msg :=
  { pixel := fun p => if v.bounds.Contains p then d.fills.foldl (paintAt p) (below.pixel p) else none
    target := fun p => if v.bounds.Contains p then d.hits.foldl (hitAt p) (below.target p) else none }

def stopButton : FixedButton Bool :=
  ⟨16, 16, 48, 48, .black, ⟨16, 16, 16, 16⟩, .white, "Stop operation", false⟩

structure StopVisible (v : Viewport) (o : Observation Bool) : Prop where
  margins : 16 ≤ (stopButton.box v).left ∧ 16 ≤ (stopButton.box v).top ∧
    (stopButton.box v).left + 48 + 16 ≤ v.width ∧
    (stopButton.box v).top + 48 + 16 ≤ v.height
  in_view : ∀ p, (stopButton.box v).Contains p → v.bounds.Contains p
  icon_nonempty : ∃ p, (stopButton.iconBox v).Contains p
  icon_white : ∀ p, (stopButton.iconBox v).Contains p → o.pixel p = some .white
  surround_black : ∀ p, (stopButton.box v).Contains p →
    ¬ (stopButton.iconBox v).Contains p → o.pixel p = some .black
  target_stop : ∀ p, (stopButton.box v).Contains p → o.target p = some false

def FixedButton.Valid (b : FixedButton Msg) : Prop :=
  0 ≤ b.right ∧ b.right ≤ 8192 ∧ 0 ≤ b.top ∧ b.top ≤ 8192 ∧
  0 < b.width ∧ b.width ≤ 8192 ∧ 0 < b.height ∧ b.height ≤ 8192 ∧
  0 ≤ b.icon.left ∧ 0 ≤ b.icon.top ∧ 0 < b.icon.width ∧ 0 < b.icon.height ∧
  b.icon.left + b.icon.width ≤ b.width ∧ b.icon.top + b.icon.height ≤ b.height

def FixedButton.Fits (b : FixedButton Msg) (v : Viewport) (margin : Int := 0) : Prop :=
  0 ≤ margin ∧ margin ≤ b.right ∧ margin ≤ b.top ∧
    b.right + b.width + margin ≤ v.width ∧ b.top + b.height + margin ≤ v.height

structure FixedButton.Rendered (b : FixedButton Msg) (v : Viewport)
    (o : Observation Msg) (margin : Int := 0) : Prop where
  margins : margin ≤ (b.box v).left ∧ margin ≤ (b.box v).top ∧
    (b.box v).left + b.width + margin ≤ v.width ∧
    (b.box v).top + b.height + margin ≤ v.height
  in_view : ∀ p, (b.box v).Contains p → v.bounds.Contains p
  icon_nonempty : ∃ p, (b.iconBox v).Contains p
  icon_paint : ∀ p, (b.iconBox v).Contains p → o.pixel p = some b.iconColor
  surround_paint : ∀ p, (b.box v).Contains p →
    ¬ (b.iconBox v).Contains p → o.pixel p = some b.background
  target : ∀ p, (b.box v).Contains p → o.target p = some b.action

abbrev BrowserModel (Msg : Type) :=
  Viewport → Css.Stylesheet → Html.Tree Msg → Observation Msg → Observation Msg → Prop

def ModelsFixedButtons (browser : BrowserModel Msg) (v : Viewport) : Prop :=
  ∀ (button : FixedButton Msg), button.Valid → ∀ below actual,
    browser v button.stylesheet button.toView.interpret below actual →
    ∀ p, (button.box v).Contains p →
      actual.pixel p = (render v (button.display v) below).pixel p ∧
      actual.target p = (render v (button.display v) below).target p

end Web.IR.Visual
