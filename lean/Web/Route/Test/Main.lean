import Route.Route

open Web.Route

private def ensure (value : Bool) (message : String) : IO Unit :=
  unless value do throw (IO.userError message)

private def success [BEq α] (result : Except Error α) (expected : α) : Bool :=
  match result with | .ok value => value == expected | .error _ => false

private def rejected (result : Except Error α) (expected : Error) : Bool :=
  match result with | .error error => error == expected | .ok _ => false

def main : IO Unit := do
  for (raw, expected) in [
      ("/", [""]), ("/a/", ["a", ""]), ("/a//b", ["a", "", "b"]),
      ("/a/.", ["a", ""]), ("/a/%2e", ["a", ""]),
      ("/a/%2e%2E/b", ["b"]), ("/a/.%2E/", [""]),
      ("/a/%2E./b", ["b"]), ("/a\\b", ["a", "b"]),
      ("/%252e", ["%2e"]), ("/a/%5C", ["a", "\\"]),
      ("/bad%FF/../ok", ["ok"])] do
    ensure (success (parsePath raw) expected) s!"path normalization: {raw}"
  for raw in ["/a%2Fb", "/%2f"] do
    ensure (match parsePath raw with | .error (.invalidSegment _) => true | _ => false) "decoded separators"
  for raw in ["%", "%2", "%GG"] do
    ensure (rejected (decodeComponent raw) .malformedPercent) "malformed encoding"
  for raw in ["%FF", "%C0%AF", "%ED%A0%80", "%F4%90%80%80", "%E2%82"] do
    ensure (rejected (decodeComponent raw) .invalidUtf8) "invalid UTF-8"
  for text in ["", "a+b c", "&=/?#", "🦀é", "\x00", "\uFEFF"] do
    ensure (success (decodeComponent (encodeComponent text)) text) "component round trip"
    ensure (success (decodeQueryComponent (encodeQueryComponent text)) text) "form round trip"
  ensure (encodeQueryComponent "a+b ~" == "a%2Bb+%7E") "form byte set"
  ensure (success (parseQuery "x&&y=&=z&x=%2B+a") [("x", ""), ("y", ""), ("", "z"), ("x", "+ a")]) "query order"
  let project := Pattern.route "project" (Path.prefix "projects" (Path.capture Scalar.nat))
    (Query.pair (Query.optional "tab" Scalar.text) (Query.many "tag" Scalar.text))
  let router ← match Router.compile project with
    | .ok router => pure router
    | .error error => throw (IO.userError (reprStr error))
  let value := (42, some "build log", ["a+b", "🦀"])
  let url := "/projects/42?tab=build+log&tag=a%2Bb&tag=%F0%9F%A6%80"
  ensure (success (router.build value) url) "typed construction"
  ensure (success (router.parse url) (some value)) "typed parsing"
  ensure (success (router.canonicalize "/projects/%34%32?tag=a%2bb&tab=build%20log&tag=%f0%9f%a6%80") (some url)) "canonical query order"
  ensure (success (router.parse "/projects/042") none) "decimal path syntax"
  ensure (success (router.parse "/unknown") none) "not found"
  ensure (success (router.parse "/Projects/42") none) "case distinction"
  ensure (success (router.parse "/projects/42/") none) "slash distinction"
  ensure (rejected (router.parse "/projects/42?tab=x&%74ab=y") (.repeatedQuery "tab")) "decoded duplicate keys"
  ensure (rejected (router.parse "/projects/42?other=x") (.unknownQuery "other")) "unknown fields"
  for raw in [url, "/projects/42", "/projects/042", "/projects/%34%32?tag=🦀", "/unknown",
      "/projects/42?tab=x&%74ab=y", "/projects/42?other=x", "/projects/42?tab=%FF",
      "/projects/1/../42?tag=x", "/projects/42/", "/projects/42?tag=one&tag=two"] do
    let accepted := match router.parse raw with | .ok (some _) => true | _ => false
    ensure (router.schema.accepts raw == accepted) s!"derived route schema: {raw}"
  let text := Pattern.route "text" (Path.prefix "projects" (Path.capture Scalar.text)) Query.empty
  ensure (match Router.compile (project.or text) with | .error (.overlapping ..) => true | _ => false) "overlap exclusion"
  let prioritized ← match Router.compile ((project.prioritize 1).or text) with
    | .ok router => pure router
    | .error error => throw (IO.userError (reprStr error))
  ensure (rejected (prioritized.build (.inr ("42", ()))) .unbuildable) "shadowed route cannot be constructed"
  ensure (success (prioritized.build (.inr ("new", ()))) "/projects/new") "explicit priority"
  ensure (!prioritized.schema.accepts "/projects/42?unknown=x") "selected case query validation"
  let extra := Pattern.route "extensions" Path.root (Query.pair (Query.optional "x" Scalar.text) Query.extra)
  let extraRouter ← match Router.compile extra with | .ok router => pure router | .error error => throw (IO.userError (reprStr error))
  ensure (success (extraRouter.parse "/?other=1&x=2&other=3") (some ((), some "2", [("other", "1"), ("other", "3")]))) "explicit extension fields"
  ensure (match Router.compile (Pattern.route "extra" Path.root (Query.pair Query.extra Query.extra)) with
    | .error (.invalidPattern _) => true | _ => false) "ambiguous extension fields"
  ensure (Target.print ⟨["", "host"], []⟩ == "/.//host") "leading empty segment stays same-origin"
  ensure (match Target.parse "/abcdef" { bytes := 3 } with | .error (.limitExceeded ..) => true | _ => false) "byte limit"
  ensure (match Target.parse "/a/b" { segments := 1 } with | .error (.limitExceeded ..) => true | _ => false) "segment limit"
  ensure (match Target.parse "/?a=1&b=2" { queryPairs := 1 } with | .error (.limitExceeded ..) => true | _ => false) "query limit"
  let checked := Router.checked (Pattern.route "flag" (Path.capture Scalar.bool) (Query.required "n" Scalar.nat))
  for (raw, accepted) in [("/true?n=42", true), ("/false?n=9007199254740993123456789", true),
      ("/True?n=1", false), ("/true", false), ("/true?n=01", false), ("/true?n=1&n=2", false)] do
    ensure (checked.schema.accepts raw == accepted) s!"typed schema domains: {raw}"
  let mapped := Router.checked <| (Pattern.route "number" (Path.capture Scalar.nat) Query.empty).map
    (fun value => value.1) (fun value => some (value, ()))
  ensure (success (mapped.build 42) "/42") "mapped route construction"
  ensure (success (mapped.parse "/42") (some 42)) "mapped route parsing"
