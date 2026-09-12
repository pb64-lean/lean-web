import Runtime.Delivery

namespace Web.Runtime

theorem Delivery.inactive_ignored (delivery : Delivery α) (owners : Ownership)
    (operations : Operations) (inactive : owners.isLive delivery.target = false) :
    delivery.accept owners operations = (operations, false) := by
  simp [Delivery.accept, inactive]

end Web.Runtime
