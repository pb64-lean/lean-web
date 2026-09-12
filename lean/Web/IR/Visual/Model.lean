import IR.Model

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

structure Viewport where
  width : Int
  height : Int
  deriving DecidableEq, Repr

def Viewport.bounds (v : Viewport) : Rect := ⟨0, 0, v.width, v.height⟩

inductive Color where
  | black | white | red
  deriving DecidableEq, Repr

def Color.css : Color → String
  | .black => "rgb(0,0,0)"
  | .white => "rgb(255,255,255)"
  | .red => "rgb(255,0,0)"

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

def FixedButton.toView (b : FixedButton Msg) : IR.View Msg :=
  .element ⟨.html, "button"⟩
    [attr "type" "button", attr "aria-label" b.label,
     attr "style" ("all:initial;appearance:none;display:block;position:fixed;z-index:1;" ++
       "box-sizing:border-box;border:0;padding:0;margin:0;border-radius:0;outline:none;overflow:hidden;" ++
       s!"right:{b.right}px;top:{b.top}px;width:{b.width}px;height:{b.height}px;background:{b.background.css};")]
    [.disabled false]
    [{ eventType := .click, handle := fun _ => some b.action }]
    [.element ⟨.html, "span"⟩
      [attr "aria-hidden" "true", attr "style"
        ("all:initial;display:block;position:absolute;pointer-events:none;" ++
         s!"left:{b.icon.left}px;top:{b.icon.top}px;width:{b.icon.width}px;height:{b.icon.height}px;background:{b.iconColor.css};")]
      [] [] []]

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

abbrev BrowserModel (Msg : Type) :=
  Viewport → Html.Tree Msg → Observation Msg → Observation Msg → Prop

def ModelsFixedButtons (browser : BrowserModel Msg) (v : Viewport) : Prop :=
  ∀ (button : FixedButton Msg), button.Valid → ∀ below actual,
    browser v button.toView.interpret below actual →
    actual = render v (button.display v) below

end Web.IR.Visual
