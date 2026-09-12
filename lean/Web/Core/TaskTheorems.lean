import Core.Task

namespace Web

@[simp] theorem Task.pure_bind (value : α) (next : α → Task effects β) :
    (Task.pure value).bind next = next value := rfl

@[simp] theorem Task.bind_pure (task : Task effects α) : task.bind .pure = task := by
  induction task with
  | pure value => rfl
  | request op next ih =>
    simp only [Task.bind]
    congr 1
    funext outcome
    exact ih outcome

theorem Task.bind_assoc (task : Task effects α) (next : α → Task effects β)
    (finish : β → Task effects γ) :
    (task.bind next).bind finish = task.bind (fun value => (next value).bind finish) := by
  induction task with
  | pure value => rfl
  | request op resume ih =>
    simp only [Task.bind]
    congr 1
    funext outcome
    exact ih outcome

instance : LawfulMonad (Task effects) :=
  LawfulMonad.mk' _ Task.bind_pure Task.pure_bind Task.bind_assoc

@[simp] theorem Task.translate_identity (task : Task effects α) :
    task.translate Task.perform = task := by
  induction task with
  | pure value => rfl
  | request op next ih =>
    simp only [Task.translate, Task.perform, Task.bind]
    congr 1
    funext outcome
    exact ih outcome

theorem Task.run_more (task : Task effects α) (handle : effects.Handler)
    (fuel extra : Nat) (value : α) (completed : task.run fuel handle = some value) :
    task.run (fuel + extra) handle = some value := by
  induction fuel generalizing task with
  | zero =>
    cases task with
    | pure result => simpa [Task.run] using completed
    | request op next => simp [Task.run] at completed
  | succ fuel ih =>
    cases task with
    | pure result => simpa [Task.run] using completed
    | request op next =>
      simp only [Task.run] at completed
      simpa [Task.run, Nat.succ_add] using ih (next (handle op)) completed

end Web
