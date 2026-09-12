import IR.Patch

namespace Web.IR

variable {Selected Msg : Type} {render : String → Selected → Html.Tree Msg}

structure KeyedItem (render : String → Selected → Html.Tree Msg) where
  key : String
  selected : Selected
  tree : Html.Tree Msg
  represents : tree = render key selected

def KeyedItem.initialize (render : String → Selected → Html.Tree Msg) (value : String × Selected) : KeyedItem render :=
  ⟨value.1, value.2, render value.1 value.2, rfl⟩

structure KeyedRows (render : String → Selected → Html.Tree Msg) where
  items : List (KeyedItem render)
  children : List (String × Html.Tree Msg)
  represents : children = items.map (fun item => (item.key, item.tree))

def KeyedRows.values (rows : KeyedRows render) : List (String × Selected) :=
  rows.items.map fun item => (item.key, item.selected)

def KeyedRows.empty (render : String → Selected → Html.Tree Msg) : KeyedRows render := ⟨[], [], rfl⟩

def KeyedRows.cons (item : KeyedItem render) (tail : KeyedRows render) : KeyedRows render :=
  ⟨item :: tail.items, (item.key, item.tree) :: tail.children, by simp [tail.represents]⟩

def KeyedRows.initialize (render : String → Selected → Html.Tree Msg) : List (String × Selected) → KeyedRows render
  | [] => .empty render
  | value :: rest => .cons (.initialize render value) (.initialize render rest)

private theorem initialized_values (render : String → Selected → Html.Tree Msg) (values : List (String × Selected)) :
    (KeyedRows.initialize render values).values = values := by
  induction values with
  | nil => rfl
  | cons value rest ih => simpa [KeyedRows.initialize, KeyedRows.cons, KeyedRows.values, KeyedItem.initialize] using congrArg (value :: ·) ih

structure KeyedRowsUpdate (before : KeyedRows render) (values : List (String × Selected)) where
  next : KeyedRows render
  selections : next.values = values
  patch : KeyedPatch Msg before.children next.children
  reused : Nat
  rendered : Nat
  structural : Bool

private def structuralUpdate (before : KeyedRows render) (values : List (String × Selected)) (budget : Nat) :
    KeyedRowsUpdate before values :=
  let next := KeyedRows.initialize render values
  ⟨next, initialized_values render values, diffKeyed budget before.children next.children, 0, values.length, true⟩

def KeyedRows.refresh [DecidableEq Selected] (before : KeyedRows render)
    (values : List (String × Selected)) (budget : Nat := 256) : KeyedRowsUpdate before values :=
  match values with
  | [] => ⟨.empty render, rfl, .nil, 0, 0, !before.items.isEmpty⟩
  | (key, selected) :: rest =>
    match items : before.items with
    | [] => structuralUpdate before ((key, selected) :: rest) budget
    | old :: oldRest =>
      if sameKey : old.key = key then
        let tail : KeyedRows render := ⟨oldRest, before.children.tail, by
          rw [before.represents, items]
          rfl⟩
        let updated := tail.refresh rest budget
        have shape : before.children = (key, old.tree) :: tail.children := by
          change before.children = (key, old.tree) :: before.children.tail
          rw [before.represents, items]
          simp only [List.map_cons, List.tail_cons, sameKey]
        if sameValue : old.selected = selected then
          let item : KeyedItem render := ⟨key, selected, old.tree, by rw [old.represents, sameKey, sameValue]⟩
          let next := KeyedRows.cons item updated.next
          ⟨next, by simpa [next, KeyedRows.cons, KeyedRows.values, item] using congrArg ((key, selected) :: ·) updated.selections,
            shape ▸ .aligned .keep updated.patch, updated.reused + 1, updated.rendered, updated.structural⟩
        else
          let item := KeyedItem.initialize render (key, selected)
          let next := KeyedRows.cons item updated.next
          ⟨next, by simpa [next, KeyedRows.cons, KeyedRows.values, item, KeyedItem.initialize] using congrArg ((key, selected) :: ·) updated.selections,
            shape ▸ .aligned (diffFuel budget old.tree item.tree) updated.patch,
            updated.reused, updated.rendered + 1, updated.structural⟩
      else structuralUpdate before ((key, selected) :: rest) budget
termination_by values.length

structure KeyedCache (render : String → Selected → Html.Tree Msg) where
  identity : String
  rows : KeyedRows render
  tree : Html.Tree Msg
  represents : tree = .keyed identity rows.children

def KeyedCache.items (cache : KeyedCache render) := cache.rows.items

def KeyedCache.children (cache : KeyedCache render) := cache.rows.children

def KeyedCache.values (cache : KeyedCache render) := cache.rows.values

def KeyedCache.initialize (render : String → Selected → Html.Tree Msg) (identity : String)
    (values : List (String × Selected)) : KeyedCache render :=
  let rows := KeyedRows.initialize render values
  ⟨identity, rows, .keyed identity rows.children, rfl⟩

structure KeyedUpdate (before : KeyedCache render) (values : List (String × Selected)) where
  next : KeyedCache render
  selections : next.values = values
  identity : next.identity = before.identity
  patch : Patch Msg before.tree next.tree
  reused : Nat
  rendered : Nat
  structural : Bool

def KeyedCache.refresh [DecidableEq Selected] (before : KeyedCache render)
    (values : List (String × Selected)) (budget : Nat := 256) : KeyedUpdate before values :=
  let updated := before.rows.refresh values budget
  let next : KeyedCache render := ⟨before.identity, updated.next, .keyed before.identity updated.next.children, rfl⟩
  ⟨next, updated.selections, rfl, before.represents ▸ .keyed updated.patch,
    updated.reused, updated.rendered, updated.structural⟩

end Web.IR
