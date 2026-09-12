import IR.Keyed
import IR.PatchTheorems

namespace Web.IR

variable {Selected Msg : Type} {render : String → Selected → Html.Tree Msg}

theorem KeyedRows.meaning (rows : KeyedRows render) :
    rows.children = rows.values.map (fun (key, selected) => (key, render key selected)) := by
  rw [rows.represents]
  simp only [KeyedRows.values, List.map_map]
  apply List.map_congr_left
  intro item _
  simp only [Function.comp_apply]
  rw [item.represents]

theorem keyed_cache_meaning (cache : KeyedCache render) :
    cache.tree = .keyed cache.identity (cache.values.map (fun (key, selected) => (key, render key selected))) := by
  rw [cache.represents, KeyedRows.meaning]
  rfl

theorem keyed_refresh_values [DecidableEq Selected] (before : KeyedCache render)
    (values : List (String × Selected)) (budget : Nat) :
    (before.refresh values budget).next.values = values :=
  (before.refresh values budget).selections

theorem keyed_refresh_preserves [DecidableEq Selected] (before : KeyedCache render)
    (values : List (String × Selected)) (budget : Nat) :
    (before.refresh values budget).next.tree =
      .keyed before.identity (values.map (fun (key, selected) => (key, render key selected))) := by
  rw [keyed_cache_meaning, (before.refresh values budget).identity, keyed_refresh_values]

theorem keyed_patch_preserves [DecidableEq Selected] (before : KeyedCache render)
    (values : List (String × Selected)) (budget : Nat) :
    (before.refresh values budget).patch.apply =
      .keyed before.identity (values.map (fun (key, selected) => (key, render key selected))) := by
  rw [Patch.apply_eq, keyed_refresh_preserves]

end Web.IR
