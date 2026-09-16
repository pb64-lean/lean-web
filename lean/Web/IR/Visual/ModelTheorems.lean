import IR.Visual.Model

namespace Web.IR.Visual

theorem Rect.contains_of_encloses (outer inner : Rect) (encloses : outer.Encloses inner)
    (p : Pixel) (inside : inner.Contains p) : outer.Contains p := by
  rcases encloses with ⟨hl, hr, ht, hb⟩
  rcases inside with ⟨hpl, hpr, hpt, hpb⟩
  exact ⟨by omega, by omega, by omega, by omega⟩

theorem Rect.not_contains_of_disjoint (left right : Rect) (disjoint : left.Disjoint right)
    (p : Pixel) (inside : left.Contains p) : ¬ right.Contains p := by
  intro other
  dsimp [Rect.Contains] at inside other
  rcases disjoint with h | h | h | h <;> omega

theorem Rect.contains_intersect (left right : Rect) (p : Pixel) :
    (left.intersect right).Contains p ↔ left.Contains p ∧ right.Contains p := by
  simp only [Rect.Contains, Rect.intersect]
  omega

theorem Rect.disjoint_below (upper : Rect) (gap height : Int) (separated : 0 ≤ gap) :
    upper.Disjoint (upper.below gap height) := by
  exact Or.inr (Or.inr (Or.inl (by dsimp [Rect.below]; omega)))

theorem DisplayList.clipped_within (display : DisplayList Msg) (bounds : Rect) :
    (display.clipped bounds).Within bounds := by
  constructor
  · intro fill member p _ clip
    obtain ⟨original, _, rfl⟩ := List.mem_map.mp member
    exact (Rect.contains_intersect _ _ p).mp clip |>.2
  · intro hit member p _ clip
    obtain ⟨original, _, rfl⟩ := List.mem_map.mp member
    exact (Rect.contains_intersect _ _ p).mp clip |>.2

theorem DisplayList.within_of_encloses (display : DisplayList Msg) (inner outer : Rect)
    (within : display.Within inner) (encloses : outer.Encloses inner) : display.Within outer := by
  exact ⟨fun fill member p rect clip => outer.contains_of_encloses inner encloses p
    (within.1 fill member p rect clip),
    fun hit member p rect clip => outer.contains_of_encloses inner encloses p
    (within.2 hit member p rect clip)⟩

theorem render_outside (v : Viewport) (display : DisplayList Msg) (bounds : Rect)
    (within : display.Within bounds) (below : Observation Msg) (p : Pixel)
    (outside : ¬ bounds.Contains p) :
    (render v display below).pixel p = (if v.bounds.Contains p then below.pixel p else none) ∧
    (render v display below).target p = (if v.bounds.Contains p then below.target p else none) := by
  have paint : ∀ fills : List Fill,
      (∀ fill ∈ fills, fill.rect.Contains p → fill.clip.Contains p → bounds.Contains p) →
      ∀ old, fills.foldl (paintAt p) old = old := by
    intro fills
    induction fills with
    | nil => intro _ _; rfl
    | cons fill rest ih =>
      intro contained old
      have skip : ¬ (fill.rect.Contains p ∧ fill.clip.Contains p) :=
        fun ⟨rect, clip⟩ => outside (contained fill (by simp) rect clip)
      simp only [List.foldl_cons, paintAt, ite_eq_right skip]
      exact ih (fun next member => contained next (by simp [member])) old
  have hit : ∀ hits : List (HitRegion Msg),
      (∀ hit ∈ hits, hit.rect.Contains p → hit.clip.Contains p → bounds.Contains p) →
      ∀ old, hits.foldl (hitAt p) old = old := by
    intro hits
    induction hits with
    | nil => intro _ _; rfl
    | cons region rest ih =>
      intro contained old
      have skip : ¬ (region.rect.Contains p ∧ region.clip.Contains p) :=
        fun ⟨rect, clip⟩ => outside (contained region (by simp) rect clip)
      simp only [List.foldl_cons, hitAt, ite_eq_right skip]
      exact ih (fun next member => contained next (by simp [member])) old
  simp only [render]
  simp [paint display.fills (fun fill member => within.1 fill member p),
    hit display.hits (fun region member => within.2 region member p)]

theorem render_append (v : Viewport) (below above : DisplayList Msg) (base : Observation Msg) :
    render v (below.append above) base = render v above (render v below base) := by
  cases base
  simp only [render, DisplayList.append, List.foldl_append]
  congr 1 <;> funext p <;> split <;> simp_all

theorem render_preserved_by_disjoint (v : Viewport) (above : DisplayList Msg)
    (lowerBounds upperBounds : Rect) (within : above.Within upperBounds)
    (disjoint : lowerBounds.Disjoint upperBounds) (below : Observation Msg) (p : Pixel)
    (visible : v.bounds.Contains p) (inside : lowerBounds.Contains p) :
    (render v above below).pixel p = below.pixel p ∧
    (render v above below).target p = below.target p := by
  have outside := lowerBounds.not_contains_of_disjoint upperBounds disjoint p inside
  simpa [visible] using render_outside v above upperBounds within below p outside

theorem stop_valid : stopButton.Valid := by
  unfold FixedButton.Valid
  decide

theorem FixedButton.rendered (b : FixedButton Msg) (v : Viewport) (margin : Int)
    (valid : b.Valid) (fits : b.Fits v margin) (below : Observation Msg) :
    b.Rendered v (render v (b.display v) below) margin := by
  rcases valid with ⟨hr, _, ht, _, hw, _, hh, _, hil, hit, hiw, hih, hir, hib⟩
  rcases fits with ⟨hm, hmr, hmt, hmw, hmh⟩
  have hbox : ∀ p, (b.box v).Contains p → v.bounds.Contains p := by
    intro p hp
    dsimp [Rect.Contains, FixedButton.box, Viewport.bounds] at hp ⊢
    rcases hp with ⟨hx0, hx1, hy0, hy1⟩
    exact ⟨by omega, by omega, by omega, by omega⟩
  have hicon : ∀ p, (b.iconBox v).Contains p → (b.box v).Contains p := by
    intro p hp
    dsimp [Rect.Contains, FixedButton.iconBox, FixedButton.box] at hp ⊢
    rcases hp with ⟨hx0, hx1, hy0, hy1⟩
    exact ⟨by omega, by omega, by omega, by omega⟩
  refine ⟨?_, hbox, ?_, ?_, ?_, ?_⟩
  · dsimp [FixedButton.box]
    exact ⟨by omega, by omega, by omega, by omega⟩
  · refine ⟨⟨v.width - b.right - b.width + b.icon.left, b.top + b.icon.top⟩, ?_⟩
    dsimp [Rect.Contains, FixedButton.iconBox, FixedButton.box]
    exact ⟨by omega, by omega, by omega, by omega⟩
  · intro p hp
    have hb := hicon p hp
    have hv := hbox p hb
    simp [render, FixedButton.display, paintAt, hp, hb, hv]
  · intro p hb hn
    have hv := hbox p hb
    simp [render, FixedButton.display, paintAt, hb, hn, hv]
  · intro p hb
    have hv := hbox p hb
    simp [render, FixedButton.display, hitAt, hb, hv]

theorem FixedButton.rendered_in_browser (b : FixedButton Msg) (v : Viewport)
    (margin : Int) (valid : b.Valid) (fits : b.Fits v margin)
    (browser : BrowserModel Msg) (models : ModelsFixedButtons browser v)
    (below actual : Observation Msg)
    (frame : browser v b.stylesheet b.toView.interpret below actual) :
    b.Rendered v actual margin := by
  have result := b.rendered v margin valid fits below
  have agrees := models b valid below actual frame
  refine ⟨result.margins, result.in_view, result.icon_nonempty, ?_, ?_, ?_⟩
  · intro p hp
    have inside : (b.box v).Contains p := by
      rcases valid with ⟨_, _, _, _, _, _, _, _, hl, ht, _, _, hr, hb⟩
      dsimp [FixedButton.iconBox, FixedButton.box, Rect.Contains] at hp ⊢
      rcases hp with ⟨hx0, hx1, hy0, hy1⟩
      exact ⟨by omega, by omega, by omega, by omega⟩
    rw [(agrees p inside).1]
    exact result.icon_paint p hp
  · intro p inside outside
    rw [(agrees p inside).1]
    exact result.surround_paint p inside outside
  · intro p inside
    rw [(agrees p inside).2]
    exact result.target p inside

theorem stop_visible (v : Viewport) (hw : 80 ≤ v.width) (hh : 80 ≤ v.height)
    (below : Observation Bool) : StopVisible v (render v (stopButton.display v) below) := by
  have fits : stopButton.Fits v 16 := by
    dsimp [FixedButton.Fits, stopButton]
    exact ⟨by omega, by omega, by omega, by omega, by omega⟩
  have rendered := stopButton.rendered v 16 stop_valid fits below
  exact ⟨rendered.margins, rendered.in_view, rendered.icon_nonempty,
    rendered.icon_paint, rendered.surround_paint, rendered.target⟩

theorem stop_visible_in_browser (browser : BrowserModel Bool) (v : Viewport)
    (hw : 80 ≤ v.width) (hh : 80 ≤ v.height) (models : ModelsFixedButtons browser v)
    (below actual : Observation Bool)
    (frame : browser v stopButton.stylesheet stopButton.toView.interpret below actual) : StopVisible v actual := by
  have fits : stopButton.Fits v 16 := by
    dsimp [FixedButton.Fits, stopButton]
    exact ⟨by omega, by omega, by omega, by omega, by omega⟩
  have result := stopButton.rendered_in_browser v 16 stop_valid fits browser models below actual frame
  exact ⟨result.margins, result.in_view, result.icon_nonempty,
    result.icon_paint, result.surround_paint, result.target⟩

theorem stop_handler :
    ∃ event : Html.EventBinding Bool, event.eventType = .click ∧
      (∀ payload, event.handle payload = some false) ∧
      ∃ name attrs props children,
        stopButton.toView.interpret = .element name attrs props [event] children := by
  refine ⟨{ eventType := .click, handle := fun _ => some false }, rfl, fun _ => rfl, ?_⟩
  simp only [FixedButton.toView, IR.View.interpret, stopButton]
  exact ⟨_, _, _, _, rfl⟩

end Web.IR.Visual
