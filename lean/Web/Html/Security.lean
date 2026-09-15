import Html.Types

namespace Web.Html

inductive ContentIssue where
  | activeElement (name : String)
  | activeField (name : String)
  | ownedField (name : String)
  | unsupportedUrl (name : String)
  deriving DecidableEq, Repr

def localFieldName (name : String) : String :=
  (name.toLower.splitOn ":").getLast?.getD ""

def isUrlField (name : String) : Bool :=
  ["href", "src", "action", "formaction", "poster", "cite", "background", "longdesc",
    "manifest", "profile", "data", "codebase", "classid"].contains (localFieldName name)

def isActiveField (name : String) : Bool :=
  let fieldName := localFieldName name
  fieldName.startsWith "on" || fieldName == "srcdoc"

private def isAsciiAlpha (character : Char) : Bool :=
  let value := character.toNat
  (65 ≤ value && value ≤ 90) || (97 ≤ value && value ≤ 122)

private def schemePrefix : List Char → List Char → Option String
  | [], _ => none
  | ':' :: _, reversed => some (String.ofList reversed.reverse)
  | character :: rest, reversed =>
    if isAsciiAlpha character || (48 ≤ character.toNat && character.toNat ≤ 57) ||
        character == '+' || character == '-' || character == '.' then
      schemePrefix rest (character :: reversed)
    else none

def isResourceUrl (value : String) : Bool :=
  let token := value.drop "web-resource:".length |>.toString
  value.startsWith "web-resource:" && token.length == 32 &&
    token.toList.all (fun character => character.isDigit ||
      ('a' ≤ character && character ≤ 'f'))

def allowsUrlScheme (value : String) (runtimeUrls : Bool := true) : Bool :=
  let characters := value.toList.filter fun character =>
    character != '\t' && character != '\n' && character != '\r'
  let scheme := match characters.dropWhile (fun character => character.toNat ≤ 32) with
    | first :: rest => if isAsciiAlpha first then schemePrefix rest [first] else none
    | [] => none
  match scheme with
  | none => true
  | some scheme => ["http", "https", "mailto", "tel"].contains scheme.toLower ||
      (runtimeUrls && isResourceUrl value)

private def isSpace (character : Char) : Bool :=
  character == ' ' || character == '\t' || character == '\n' || character == '\r' ||
    character.toNat == 12

private def isTrimSpace (character : Char) : Bool :=
  let value := character.toNat
  isSpace character || [11, 160, 5760, 8232, 8233, 8239, 8287, 12288, 65279].contains value ||
    (8192 ≤ value && value ≤ 8202)

private def isRefresh (value : String) : Bool :=
  let characters := value.toList.dropWhile isTrimSpace
  (String.ofList (characters.reverse.dropWhile isTrimSpace).reverse).toLower == "refresh"

private inductive SrcsetState where
  | separators
  | url
  | descriptors
  | parentheses

private def srcsetTokens : List Char → SrcsetState → List Char → List String → List String
  | [], .url, token, urls =>
      (String.ofList (token.dropWhile (· == ',')).reverse :: urls).reverse
  | [], _, _, urls => urls.reverse
  | character :: rest, .separators, _, urls =>
      if isSpace character || character == ',' then srcsetTokens rest .separators [] urls
      else srcsetTokens rest .url [character] urls
  | character :: rest, .url, token, urls =>
      if isSpace character then
        let value := String.ofList (token.dropWhile (· == ',')).reverse
        let next := if token.head? == some ',' then .separators else .descriptors
        srcsetTokens rest next [] (value :: urls)
      else srcsetTokens rest .url (character :: token) urls
  | character :: rest, .descriptors, _, urls =>
      let next := if character == ',' then .separators
        else if character == '(' then .parentheses else .descriptors
      srcsetTokens rest next [] urls
  | character :: rest, .parentheses, _, urls =>
      srcsetTokens rest (if character == ')' then .descriptors else .parentheses) [] urls

private def fieldIssues (name : String) (value : Option String) (runtimeUrls : Bool) : List ContentIssue :=
  if isActiveField name then [.activeField name]
  else match value with
    | none => []
    | some value =>
      let fieldName := localFieldName name
      let values := if ["ping", "archive"].contains fieldName then
          (String.ofList (value.toList.map fun character => if isSpace character then ' ' else character)).splitOn " "
        else if ["srcset", "imagesrcset"].contains fieldName then
          srcsetTokens value.toList .separators [] []
        else if isUrlField name then [value]
        else []
      if values.all (fun value => allowsUrlScheme value runtimeUrls) then [] else [.unsupportedUrl name]

private def attributeName : Attribute → AttributeName
  | .text name _ | .boolean name _ => name

private def customPropertyIssues (name : String) (value : Option String) (runtimeUrls : Bool) : List ContentIssue :=
  if ["innerHTML", "outerHTML", "textContent", "innerText", "outerText", "children", "childNodes"].contains name then
    [.ownedField name]
  else if (isUrlField name || ["ping", "archive", "srcset", "imagesrcset"].contains (localFieldName name)) &&
      value.isNone then [.unsupportedUrl name]
  else fieldIssues name value runtimeUrls

def contentIssues (name : ElementName) (attributes : List Attribute)
    (properties : List Property) (runtimeUrls : Bool := true) : List ContentIssue :=
  let tag := localFieldName name.localName
  let active := if tag == "script" then [.activeElement name.localName] else []
  let fields := attributes.flatMap fun attr =>
    fieldIssues (attributeName attr).localName attr.serializedValue runtimeUrls
  let propertyErrors := properties.flatMap fun property => match property with
    | .customText name value => customPropertyIssues name (some value) runtimeUrls
    | .customBoolean name _ | .customInteger name _ => customPropertyIssues name none runtimeUrls
    | _ => []
  let refreshIssues := if tag == "meta" && (attributes.any (fun attr =>
      localFieldName (attributeName attr).localName == "http-equiv" &&
        isRefresh (attr.serializedValue.getD "")) ||
      properties.any (fun property => match property with
        | .customText field value => field.toLower == "httpequiv" && isRefresh value
        | _ => false)) then
      [.activeElement name.localName] else []
  let svg := name.space == .svg || name.space == .custom "http://www.w3.org/2000/svg"
  let animation := if svg && ["animate", "set"].contains tag then
      attributes.flatMap fun attr =>
        let target := attr.serializedValue.getD ""
        if (attributeName attr).localName == "attributeName" &&
            (isActiveField target || isUrlField target) then [.activeField target]
        else []
    else []
  active ++ fields ++ propertyErrors ++ refreshIssues ++ animation

end Web.Html
