import Route.Model

namespace Web.Route.Router

theorem build_parse [DecidableEq α] (router : Router α) (value : α) (url : String)
    (built : router.build value = .ok url) : router.parse url = .ok (some value) := by
  cases selected : router.cases.findSome? (fun entry => entry.encode value) with
  | none => simp [build, selected] at built
  | some target =>
    cases parsed : router.parse target.print with
    | error error => simp [build, selected, parsed] at built
    | ok result =>
      cases result with
      | none => simp [build, selected, parsed] at built
      | some result =>
        by_cases equal : result = value
        · simp [build, selected, parsed, equal, pure, Except.pure] at built
          subst url
          simpa [equal] using parsed
        · simp [build, selected, parsed, equal] at built

theorem canonicalize_parse [DecidableEq α] (router : Router α) (input url : String)
    (canonical : router.canonicalize input = .ok (some url)) :
    router.parse url = router.parse input := by
  unfold canonicalize at canonical
  cases parsed : router.parse input with
  | error error => simp [parsed, bind, Except.bind] at canonical
  | ok value =>
    cases value with
    | none => simp [parsed, bind, Except.bind, pure, Except.pure] at canonical
    | some value =>
      cases built : router.build value with
      | error error => simp [parsed, built, bind, Except.bind] at canonical
      | ok output =>
        simp [parsed, built, bind, Except.bind, pure, Except.pure] at canonical
        subst output
        exact build_parse router value url built

end Web.Route.Router
