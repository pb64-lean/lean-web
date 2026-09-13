import Workspace.Server.Test.Support

namespace Web.Examples.Workspace.Server.Test

open System

private def defaultSite (inputs : Inputs) : IO Unit :=
  IO.FS.withTempDir fun directory =>
    withServer { program := inputs.program, site := none, dataFile := directory / "workspace.json" } fun server => do
      let page ← request server "/"
      equal "Default page status" page.status 200
      expect "Default page contains Harbor" ((← text page).contains "Harbor")
      equal "Default workspace" (← workspace server) seed

private def mutations (inputs : Inputs) : IO Unit := fixture inputs fun f => do
  let server ← f.server
  let before ← workspace server
  equal "Initial workspace" before seed
  equal "Initial file" (← savedWorkspace f.options.dataFile) before
  equal "Private file permissions" (← fileMode f.options.dataFile) 0o600
  let mut state ← responseWorkspace (← post server (← command before "create" (← draft before))
    #[("origin", server.url)])
  let some created := state.items.find? (·.id == before.nextId)
    | throw <| IO.userError "Created task not found"
  equal "Created title" created.title "Prepare the customer interview"
  equal "Created revision" state.revision 1
  let edited := { created with title := "Share the customer interview", status := "review", assignee := "Jules" }
  state ← responseWorkspace (← post server (← command state "update" edited))
  equal "Updated task" (state.items.find? (·.id == created.id)) (some edited)
  state ← responseWorkspace (← post server (← command state "delete" edited))
  expect "Deleted task is absent" (!(state.items.any (·.id == created.id)))
  state ← responseWorkspace (← post server (← command state "restore" edited))
  equal "Restored revision" state.revision 4
  equal "Restored task" (state.items.find? (·.id == created.id)) (some edited)
  expect "Restore activity" (state.activity.head?.any (·.text.contains "Restored"))
  equal "Saved mutations" (← savedWorkspace f.options.dataFile) state
  f.restart
  equal "Mutations survive restart" (← workspace (← f.server)) state
  equal "Only the workspace file remains"
    ((← (f.directory / "private").readDir).map (·.fileName)) #["workspace.json"]

private def concurrentWrites (inputs : Inputs) : IO Unit := fixture inputs fun f => do
  let server ← f.server
  let before ← workspace server
  let first ← command before "create" (← draft before "First concurrent edit")
  let second ← command before "create" (← draft before "Second concurrent edit")
  let ready ← IO.Promise.new
  let tasks ← #[first, second].mapM fun body => IO.asTask (do
    discard <| IO.wait ready.result!
    post server body) .dedicated
  ready.resolve ()
  let results ← tasks.mapM fun task => do IO.ofExcept (← IO.wait task)
  equal "One successful concurrent write" (results.filter (·.status == 200)).size 1
  equal "One conflicting concurrent write" (results.filter (·.status == 409)).size 1
  for response in results.filter (·.status == 409) do
    expect "Conflict message" ((← field (← json (← text response)) "error").startsWith "conflict:")
  let state ← workspace server
  equal "Concurrent revision" state.revision 1
  equal "Concurrent item count" state.items.length (before.items.length + 1)
  equal "Concurrent file" (← savedWorkspace f.options.dataFile) state

private def fullWorkspace (inputs : Inputs) : IO Unit := do
  let template ← draft seed
  let initial : Workspace := { seed with
    nextId := 201
    items := (List.range 200).map fun index => { template with
      id := index + 1, title := s!"Detailed task {index + 1}",
      description := String.join (List.replicate 1000 "\\\n") } }
  let encoded ← checked "Large initial workspace" (encodeWorkspace initial)
  expect "Large file exceeds 256 KiB" (encoded.toUTF8.size > 262144)
  fixture inputs (fun f => do
    let server ← f.server
    equal "Large initial state" (← workspace server) initial
    let some last := initial.items[199]? | throw <| IO.userError "Missing final task"
    let changed := { last with title := "Finish the detailed review", status := "review" }
    let body ← command initial "update" changed
    expect "Individual update fits the request limit" (body.toUTF8.size < 65536)
    let state ← responseWorkspace (← post server body)
    equal "Large update revision" state.revision 1
    equal "Large update count" state.items.length 200
    equal "Large updated item" state.items[199]? (some changed)
    equal "Large saved workspace" (← savedWorkspace f.options.dataFile) state
    f.restart
    let server ← f.server
    equal "Large workspace survives restart" (← workspace server) state
    equal "Full workspace rejects creation"
      (← post server (← command state "create" (← draft state))).status 422
    equal "Full workspace remains unchanged" (← workspace server) state) (some initial)

private def invalidInput (inputs : Inputs) : IO Unit := fixture inputs fun f => do
  let server ← f.server
  let before ← workspace server
  let saved ← IO.FS.readFile f.options.dataFile
  let item ← draft before
  let valid ← command before "create" item
  let extra := (valid.dropEnd 1).toString ++ ",\"extra\":true}"
  for body in ["{", "null", "{}", extra,
      ← command before "create" { item with title := "" },
      ← command before "create" { item with due := "2026-02-30" },
      ← command before "create" { item with project := 42 },
      ← command before "reset" item] do
    let response ← post server body
    equal "Invalid command status" response.status 422
    discard <| field (← json (← text response)) "error"
  for headers in [#[("origin", "https://other.example")], #[("origin", "null")],
      #[("sec-fetch-site", "cross-site")]] do
    let response ← post server valid headers
    equal "Cross-origin rejection" response.status 403
    equal "Cross-origin response header" (response.headers.get? "access-control-allow-origin") none
  equal "Wrong media type" (← post server "{}" #[("content-type", "text/plain")]).status 415
  equal "Invalid UTF-8" (← request server "/api/workspace" "POST" ⟨#[0xc3, 0x28]⟩
    #[("content-type", "application/json")]).status 400
  equal "Oversized body" (← post server (String.ofList (List.replicate 65537 ' '))).status 413
  let response ← request server "/api/workspace" "DELETE"
  equal "Unsupported method" response.status 405
  equal "Allowed methods" (response.headers.get? "allow") (some "GET, HEAD, POST")
  equal "Invalid requests preserve state" (← workspace server) before
  equal "Invalid requests preserve file bytes" (← IO.FS.readFile f.options.dataFile) saved

private def chunkedLimit (inputs : Inputs) : IO Unit := fixture inputs fun f => do
  let server ← f.server
  let before ← workspace server
  equal "Chunked body limit" (← chunkedPost server).status 413
  equal "Chunked rejection preserves state" (← workspace server) before

private def writeFailure (inputs : Inputs) : IO Unit := fixture inputs fun f => do
  let server ← f.server
  let before ← workspace server
  let backup : FilePath := f.options.dataFile.toString ++ ".backup"
  IO.FS.rename f.options.dataFile backup
  IO.FS.createDirAll f.options.dataFile
  let body ← command before "create" (← draft before)
  equal "Replacement failure" (← post server body).status 500
  equal "Failed replacement preserves state" (← workspace server) before
  equal "Failed replacement preserves backup" (← savedWorkspace backup) before
  expect "Failed replacement cleans temporary files"
    (!((← (f.directory / "private").readDir).any (·.fileName.endsWith ".tmp")))
  IO.FS.removeDirAll f.options.dataFile
  IO.FS.rename backup f.options.dataFile
  equal "Retry succeeds" (← post server body).status 200
  equal "Retry revision" (← workspace server).revision 1

private def damagedStartup (inputs : Inputs) : IO Unit := IO.FS.withTempDir fun directory => do
  let options : Options := {
    program := inputs.program, site := some inputs.site
    dataFile := directory / "workspace.json" }
  for content in ["not json".toUTF8, "{}".toUTF8, ⟨#[0xc3, 0x28]⟩] do
    IO.FS.writeBinFile options.dataFile content
    rejectsStartup options
    equal "Damaged file bytes" (← IO.FS.readBinFile options.dataFile).data content.data
  rejectsStartup { options with dataFile := inputs.site / "public" / "workspace.json" }
    "outside the public directory"

private def assetEscape (inputs : Inputs) : IO Unit := IO.FS.withTempDir fun directory => do
  let site := directory / "site"
  IO.FS.createDirAll (site / "manifests")
  IO.FS.createDirAll (site / "public")
  for name in ["assets.json", "routes.json"] do
    symlink (← IO.FS.realPath (inputs.site / "manifests" / name)) (site / "manifests" / name)
  let privateFile := directory / "private.txt"
  IO.FS.writeFile privateFile "Private server content"
  let some asset := (← assets inputs)[0]? | throw <| IO.userError "Missing asset"
  let target := site / "public" / (← field asset "path")
  IO.FS.createDirAll (target.parent.getD site)
  symlink privateFile target
  rejectsStartup { program := inputs.program, site := some site, dataFile := directory / "workspace.json" }
    "same artifact"

private def routes (inputs : Inputs) : IO Unit := fixture inputs fun f => do
  let server ← f.server
  let index ← request server "/" "GET" .empty #[("accept", "text/html")]
  equal "Index status" index.status 200
  let html ← text index
  expect "Index is HTML" (html.toLower.contains "<html")
  for path in ["/tasks", "/projects/2", "/activity", "/page-that-does-not-exist"] do
    let response ← request server path "GET" .empty #[("accept", "text/html")]
    equal (path ++ " status") response.status 200
    equal (path ++ " content") (← text response) html
  for path in ["/api/missing", "/manifests/assets.json", "/%6danifests/routes.json",
      "/maps/main.mjs.map", "/server/main.mjs"] do
    equal (path ++ " status")
      (← request server path "GET" .empty #[("accept", "text/html")]).status 404
  equal "Missing CSS" (← request server "/missing.css").status 404
  let head ← request server "/api/workspace" "HEAD"
  equal "HEAD status" head.status 200
  equal "HEAD body" head.body.size 0
  let some asset := (← assets inputs).find? fun value =>
      (value.getObjValAs? Bool "immutable").toOption == some true
    | throw <| IO.userError "Missing immutable asset"
  let response ← request server ("/" ++ (← field asset "path"))
  equal "Asset status" response.status 200
  expect "Immutable cache policy" ((response.headers.get? "cache-control").any (·.contains "immutable"))
  equal "Asset content type protection" (response.headers.get? "x-content-type-options") (some "nosniff")

private def deployment (inputs : Inputs) : IO Unit := IO.FS.withTempDir fun directory => do
  let artifact := directory / "site"
  copyTree inputs.artifact artifact
  let options : Options := {
    program := artifact / "run", site := some artifact
    dataFile := directory / "private" / "workspace.json", hostname := "localhost"
    env := #[("PATH", some "")], inheritEnv := false }
  let saved ← withServer options fun server => do
    let before ← workspace server
    let saved ← responseWorkspace (← post server
      (← command before "create" (← draft before "Saved by the native deployment")))
    equal "Deployment revision" saved.revision 1
    equal "Deployment file" (← savedWorkspace options.dataFile) saved
    return saved
  withServer options fun server => do
    equal "Deployment survives restart" (← workspace server) saved
    let page ← request server "/tasks" "GET" .empty #[("accept", "text/html")]
    equal "Deployment page status" page.status 200
    expect "Deployment page is HTML" ((← text page).toLower.contains "<html")

def run (inputs : Inputs) : IO Unit := do
  for (name, test) in [
      ("default site", defaultSite), ("persistent mutations", mutations),
      ("concurrent writes", concurrentWrites), ("full workspace", fullWorkspace),
      ("invalid input and origins", invalidInput), ("chunked body limit", chunkedLimit),
      ("write failure and retry", writeFailure), ("damaged startup", damagedStartup),
      ("asset symlink escape", assetEscape), ("routes and private paths", routes),
      ("relocated deployment", deployment)] do
    try
      test inputs
      IO.println ("PASS " ++ name)
    catch error => throw <| IO.userError (name ++ ": " ++ toString error)

end Web.Examples.Workspace.Server.Test

def main (arguments : List String) : IO Unit := do
  let [program, site, artifact] := arguments
    | throw <| IO.userError "Usage: workspace_server_test SERVER DIST SERVER_ARTIFACT"
  let cwd ← IO.currentDir
  Web.Examples.Workspace.Server.Test.run {
    program := cwd / program, site := cwd / site, artifact := cwd / artifact }
