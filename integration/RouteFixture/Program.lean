import Route.Route
import Core.Transition
import Html.Model

namespace Web.Integration.RouteFixture

open Route

abbrev Project := Nat × (Option String × List String)
abbrev RouteValue := Sum (Unit × Unit) (Sum Project (String × Unit))

def pattern : Pattern RouteValue :=
  (Pattern.route "home" Path.root Query.empty).or
    ((Pattern.route "project" (Path.prefix "projects" (Path.capture Scalar.nat))
      (Query.pair (Query.optional "tab" Scalar.text) (Query.many "tag" Scalar.text))).or
     (Pattern.route "label" (Path.prefix "labels" (Path.capture Scalar.text)) Query.empty))

def router : Except Error (Router RouteValue) := Router.compile pattern

def parseRoute (target : String) : Except Error (Option RouteValue) :=
  router.bind (·.parse target)

def routeStatus (target : String) : String :=
  match parseRoute target with
  | .error _ => "invalid"
  | .ok none => "missing"
  | .ok (some _) => "matched"

def routeTitle (target : String) : String :=
  match parseRoute target with
  | .error error => "invalid: " ++ reprStr error
  | .ok none => "Not found"
  | .ok (some (.inl _)) => "Home"
  | .ok (some (.inr (.inl (id, tab, tags)))) =>
    s!"Project {id}; tab={tab.getD ""}; tags={String.intercalate "," tags}"
  | .ok (some (.inr (.inr (label, ())))) => "Label " ++ label

def canonicalTarget (target : String) : String :=
  match router.bind (·.canonicalize target) with
  | .error error => "invalid: " ++ reprStr error
  | .ok none => "Not found"
  | .ok (some target) => target

def projectHref (id : Nat) (tab : String) (tags : Array String) : String :=
  let value : RouteValue := .inr (.inl (id, if tab.isEmpty then none else some tab, tags.toList))
  match router.bind (·.build value) with | .ok target => target | .error _ => "invalid"

def pathSummary (target : String) : String :=
  match Target.parse target with
  | .error error => "invalid: " ++ reprStr error
  | .ok target => target.print

def corpus : List String := [
  "/", "/projects/42", "/projects/%34%32?tag=a%2bb&tab=build%20log&tag=%f0%9f%a6%80",
  "/projects/9007199254740993123456789?tab=&tag=one&tag=two", "/projects/42?tab=x&%74ab=y",
  "/projects/42?other=x", "/projects/42?tab=%FF", "/projects/42?tab=%", "/projects/042",
  "/Projects/42", "/projects/42/", "/unknown", "/labels/", "/labels/a%2Fb", "/labels/%252e",
  "/labels/%2e", "/labels/%2e%2E/projects/3", "/labels/.%2e/projects/3", "/projects\\3",
  "/labels/%F0%9F%A6%80e%CC%81", "/labels/%ED%A0%80", "/labels/a+b", "/labels/%5C",
  "/a//b/", "/bad%FF/../projects/3", "/.//host", "/projects/3?tag=a+b&tag=a%2Bb",
  "/projects/3?&&tab=&", "/projects/3?tab=%EF%BB%BF", "/projects/3?tab=%00"]

def corpusResults : Array String := corpus.toArray.map fun target =>
  routeTitle target ++ "\n" ++ canonicalTarget target ++ "\n" ++ pathSummary target

structure Model where
  location : Location
  error : String := ""

inductive Msg where
  | location (value : Location)
  | push
  | replace
  | failed (error : String)
  | completed

def update (_props : Location) (model : Model) (message : Msg) :
    Step navigationEffects Model Msg Empty :=
  match message with
  | .location location =>
    ⟨{ location }, .single (.start ⟨"restore"⟩
      (TaskStart.ofTask (navigationCommitted location.sequence) (fun _ => .completed) Msg.failed)), []⟩
  | .push | .replace =>
    let mode := match message with | .replace => NavigationMode.replace | _ => .push
    let target := match message with | .replace => "/projects/7?tab=replaced" | _ => "/projects/9?tag=one&tag=two"
    ⟨model, .single (.start ⟨"navigate"⟩ (TaskStart.ofTask (navigate mode target) (fun _ => .completed) Msg.failed)), []⟩
  | .failed error => .stay { model with error }
  | .completed => .stay model

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def link (name target label : String) (extra : List Html.Attribute := []) : Html Msg :=
  .element ⟨.html, "a"⟩ ([attr "id" name, attr "href" target, attr "data-web-route" ""] ++ extra) [] [] [.text label]

def button (name title : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [attr "id" name, attr "type" "button"] [] [{ eventType := .click, handle := fun _ => some message }] [.text title]

def view (_props : Location) (model : Model) : Html Msg :=
  .element ⟨.html, "main"⟩ [] [] [] [
    .element ⟨.html, "h1"⟩ [attr "id" "title", attr "tabindex" "-1"] [] []
      [.text (if model.error.isEmpty then routeTitle model.location.target else model.error)],
    .element ⟨.html, "output"⟩ [attr "id" "target"] [] [] [.text model.location.target],
    .element ⟨.html, "output"⟩ [attr "id" "fragment"] [] [] [.text (model.location.fragment.getD "")],
    .element ⟨.html, "nav"⟩ [] [] [] [
      link "home" "/" "Home", link "project" (projectHref 42 "build log" #["a+b", "🦀"]) "Project",
      link "anchor" "/projects/42#section" "Section", link "popup" "/projects/5" "New tab" [attr "target" "_blank"],
      link "download" "/projects/5" "Download" [attr "download" "file.txt"],
      link "external" "https://example.invalid/path" "External",
      link "opt-out" "/projects/6" "Native" [attr "data-web-router" "off"],
      link "unknown" "/missing" "Missing"],
    button "push" "Push through a task" .push, button "replace" "Replace through a task" .replace,
    .element ⟨.html, "div"⟩ [attr "id" "spacer"] [] [] [],
    .element ⟨.html, "section"⟩ [attr "id" "section", attr "tabindex" "-1"] [] [] [.text "Fragment target"],
    .element ⟨.html, "div"⟩ [attr "id" "footer-space"] [] [] []]

def component : Component navigationEffects Location Model Msg Empty (Html Msg) where
  init location := { location }
  receive _ location _ := .stay { location }
  update := update
  view := view
  activate _ _ := .single (.setSubscription ⟨"location"⟩ (locationChanges Msg.location Msg.failed))

def appInit (location : Location) := component.initialState location
def appView (state : ComponentState Location Model) := component.view state.props state.state
def appActivate (state : ComponentState Location Model) := component.activate state.props state.state
def appUpdate (state : ComponentState Location Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Location Model) (location : Location) := component.transition state (.props location)

end Web.Integration.RouteFixture
