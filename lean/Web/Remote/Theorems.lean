import Remote.Model

namespace Web.Remote

theorem non_success_undeclared (endpoint : Endpoint Request Response ApplicationError)
    (response : WireResponse) (unsuccessful : isSuccess response.status = false)
    (undeclared : endpoint.errorStatuses.contains response.status = false) :
    endpoint.decodeApplicationResponse response = .error (.status response.status) := by
  simp only [Endpoint.decodeApplicationResponse, unsuccessful, undeclared, Bool.false_eq_true, ↓reduceIte]

theorem non_success_rejected (endpoint : Endpoint Request Response ApplicationError)
    (response : WireResponse) (unsuccessful : isSuccess response.status = false) (value : Response) :
    endpoint.decodeResponse response ≠ .ok value := by
  unfold Endpoint.decodeResponse
  split
  · simp
  · simp only [Endpoint.decodeApplicationResponse, unsuccessful, Bool.false_eq_true, ↓reduceIte]
    split
    · simp only [bind, Except.bind, pure, Except.pure]
      split <;> simp_all
      split <;> simp_all
    · simp

theorem request_authorization (endpoint : Endpoint Request Response ApplicationError)
    (authorize : Authentication → Authorization) (request : WireRequest)
    (valid : endpoint.validate = .ok ()) (denied : (authorize endpoint.authentication == .allow) = false) :
    endpoint.decodeRequest authorize request = .error (.authorization (authorize endpoint.authentication)) := by
  simp only [Endpoint.decodeRequest, valid, denied, Except.mapError, bind, Except.bind,
    Bool.false_eq_true, ↓reduceIte, pure, Except.pure]
  rfl

end Web.Remote
