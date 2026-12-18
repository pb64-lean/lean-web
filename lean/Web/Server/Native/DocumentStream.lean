import Server.Native.Scope
import Server.Native.Selector
import Render.Page

namespace Web.Server.Native.DocumentStream

open Std Async Web.Render Web.Render.Document

structure Options where
  maxConcurrent : Nat := 8
  maxPending : Nat := 128
  maxBoundaries : Nat := 4096
  maxOperations : Nat := 10000
  maxChunkBytes : Nat := 1048576

def Options.valid (options : Options) : Bool :=
  options.maxConcurrent > 0 && options.maxPending > 0 && options.maxBoundaries > 0 &&
    options.maxOperations > 0 && options.maxChunkBytes > 0 &&
    options.maxBoundaries ≤ 9007199254740991 && options.maxChunkBytes ≤ 9007199254740991

private structure Owner where
  id : Nat
  parent : Nat
  key : String
  ancestors : List Nat
  scope : Option Scope := none
  release : IO Unit := pure ()

private structure Pending (effects : EffectSig) where
  owner : Owner
  context : Render.Context
  fuel : Nat
  load : Web.Task effects (Content ContextAsync effects)
  failed : Diagnostic → Content ContextAsync effects

private structure Build (effects : EffectSig) where
  next : Nat := 1
  owners : Array Owner := #[]
  pending : Array (Pending effects) := #[]

private abbrev BuildM (effects : EffectSig) := StateT (Build effects) (ExceptT Diagnostic ContextAsync)

private def checked [Monad m] [MonadExceptOf Diagnostic m] (result : Except Diagnostic α) : m α :=
  match result with | .ok value => pure value | .error error => throw error

private structure Parts where
  bytes : Nat := 0
  reversed : List String := []

private def Parts.push (parts : Parts) (limit : Nat) (value : String) : Except Diagnostic Parts :=
  let bytes := parts.bytes + value.utf8ByteSize
  if bytes > limit then .error ⟨"document-stream-content-limit", [], none⟩
  else .ok {bytes, reversed := value :: parts.reversed}

private def Parts.finish (parts : Parts) : String := String.join parts.reversed.reverse

private def parentScope (root : Scope) (state : Build effects) (parent : Nat) : Scope :=
  ((state.owners.find? (·.id == parent)).bind Owner.scope).getD root

private def itemText (prepared : Prepared ContextAsync effects) (context : Render.Context)
    (item : BodyItem) (deferred : Bool) (limit : Nat) : Except Diagnostic String := do
  match item with | .entry => throw ⟨"document-unresolved-slot", context.path, context.source⟩ | _ => pure ()
  if deferred then
    match item with
    | .moduleScript _ | .classicScript _ | .entry => throw ⟨"document-stream-script", context.path, context.source⟩
    | _ => pure ()
  let (result, parts) := ((item.writeTo {prepared.options with maxBytes := limit} prepared.entryScript
    (fun part => modify (·.push part)) context : ExceptT Diagnostic (StateM (Array String)) Unit).run).run #[]
  return String.join (← result.map (fun _ => parts.toList))

private def renderContent (root : Scope) (prepared : Prepared ContextAsync effects) (options : Options)
    (fuel : Nat) (context : Render.Context) (ancestors : List Nat)
    (content : Content ContextAsync effects) : BuildM effects String := do
  match fuel with
  | 0 => throw ⟨"depth-limit", context.path, context.source⟩
  | fuel + 1 =>
      let limit := if ancestors.isEmpty then prepared.options.maxBytes else min prepared.options.maxBytes options.maxChunkBytes
      match content with
      | .failure error => throw error
      | .item item => checked (itemText prepared context item (!ancestors.isEmpty) limit)
      | .sequence items =>
          let mut parts : Parts := {}
          for pending in items do
            let part ← checked (itemText prepared context (← checked (← liftM pending)) (!ancestors.isEmpty) limit)
            parts ← checked (parts.push limit part)
          return parts.finish
      | .group children =>
          let mut parts : Parts := {}
          for child in children do
            let part ← renderContent root prepared options fuel context ancestors child
            parts ← checked (parts.push limit part)
          return parts.finish
      | .element name attributes properties children =>
          let (opening, closing, childContext) ← checked <| Content.containerParts name attributes properties prepared.options context
          let mut parts ← checked (({} : Parts).push limit opening)
          for child in children do
            let part ← renderContent root prepared options fuel childContext ancestors child
            parts ← checked (parts.push limit part)
          return (← checked (parts.push limit closing)).finish
      | .deferred key placeholder load failed =>
          if key.isEmpty || key.utf8ByteSize > 256 || key.toList.any (·.toNat == 0) then
            throw ⟨"document-stream-key", context.path, context.source⟩
          let state ← get
          let parent := ancestors.headD 0
          if state.owners.any (fun owner => owner.parent == parent && owner.key == key) then
            throw ⟨"document-stream-duplicate", context.path, context.source⟩
          if state.next > options.maxBoundaries || state.pending.size >= options.maxPending then
            throw ⟨"document-stream-limit", context.path, context.source⟩
          let owner : Owner := {id := state.next, parent, key, ancestors}
          set { state with
            next := state.next + 1
            owners := state.owners.push owner
            pending := state.pending.push {owner, context, fuel, load, failed} }
          let content ← renderContent root prepared options fuel context (owner.id :: ancestors) placeholder
          let parts ← checked (({} : Parts).push limit ("<!--web:stream:" ++ toString owner.id ++ ":" ++ toString parent ++ ":start-->"))
          let parts ← checked (parts.push limit content)
          return (← checked (parts.push limit ("<!--web:stream:" ++ toString owner.id ++ ":end-->"))).finish

private def runLoad (prepared : Prepared ContextAsync effects) (options : Options)
    (pending : Pending effects) : Async (Except Diagnostic (Content ContextAsync effects)) := do
  try
    let some scope := pending.owner.scope | return .error ⟨"document-stream-owner", [], none⟩
    scope.check
    let action : ExceptT Diagnostic ContextAsync (Content ContextAsync effects) :=
      Content.runTask (prepared.interpreter.map fun handle op => liftM (handle op)) options.maxOperations pending.load
    action.run |>.runIn scope.context
  catch _ => return .error ⟨"document-stream-loader", pending.context.path, pending.context.source⟩

private structure Running (effects : EffectSig) where
  pending : Pending effects
  task : AsyncTask (Except Diagnostic (Content ContextAsync effects))

private def chunk (owner : Owner) (html : String) (error : Option Diagnostic) (options : Options) : Except Diagnostic String := do
  let payload : Codec.Value := .object [
    ("version", .number "1"), ("id", .string (toString owner.id)),
    ("parent", .string (toString owner.parent)), ("key", .string owner.key),
    ("html", .string html), ("error", error.map (fun value => .string value.code) |>.getD .null)]
  let source ← (Codec.serialize payload {maxBytes := options.maxChunkBytes, maxStringBytes := options.maxChunkBytes} true).mapError (fun _ => ⟨"document-stream-payload", [], none⟩)
  return "<template data-web-stream-chunk=\"" ++ toString owner.id ++ "\">" ++ escapeText source ++
    "</template><!--web:stream-chunk:" ++ toString owner.id ++ ":ready-->"

private def dropDescendants (state : Build effects) (id : Nat) : IO (Build effects) := do
  let removed := state.owners.filter (fun owner => owner.ancestors.contains id)
  for owner in removed do owner.release
  return { state with
    owners := state.owners.filter (fun owner => !owner.ancestors.contains id)
    pending := state.pending.filter (fun pending => !pending.owner.ancestors.contains id) }

def write (request : Scope) (prepared : Prepared ContextAsync effects)
    (emit : String → Async Unit) (options : Options := {}) : ContextAsync Unit := do
  if !options.valid then throw <| IO.userError "WEB_STREAM_CONFIGURATION"
  let root ← Scope.new (← ContextAsync.getContext)
  let release ← request.acquire (root.close .cancelled)
  let bytes ← IO.mkRef 0
  let write : String → Async Unit := fun part => do
    root.check
    let count := (← bytes.get) + part.utf8ByteSize
    if count > prepared.options.maxBytes then throw <| IO.userError "WEB_RENDER_byte-limit"
    if part.contains Render.Document.stylesSlot || part.contains Render.Document.entrySlot then
      throw <| IO.userError "WEB_RENDER_document-reserved-slot"
    bytes.set count
    emit part
  try
    write prepared.opening
    let initial ← (renderContent root prepared options prepared.options.maxDepth
      {parent := ⟨.html, "body"⟩, ancestors := [(.html, "html")]} [] prepared.body).run {} |>.run
    let (opening, initial) ← IO.ofExcept (initial.mapError (fun error => "WEB_RENDER_" ++ error.code))
    write opening
    let mut state := initial
    let mut running : Array (Running effects) := #[]
    while !state.pending.isEmpty || !running.isEmpty do
      root.check
      while running.size < options.maxConcurrent && !state.pending.isEmpty do
        let some pending := state.pending[0]? | break
        let scope ← Scope.new (parentScope root state pending.owner.parent).context
        let release ← root.acquire (scope.close .cancelled)
        let owner := {pending.owner with scope := some scope, release}
        let pending := {pending with owner}
        state := {state with
          pending := state.pending.extract 1 state.pending.size
          owners := state.owners.map fun existing => if existing.id == owner.id then owner else existing}
        running := running.push {pending, task := ← (runLoad prepared options pending).asTask}
      let choices := running.map fun active =>
        Selectable.case (taskSelector active.task) fun result => pure (some (active.pending.owner.id, result))
      let completed ← Selectable.one (choices.push (.case root.context.doneSelector (fun _ => pure none)))
      let some (id, result) := completed | throw <| IO.userError "WEB_CANCELLED"
      let some active := running.find? (·.pending.owner.id == id) | throw <| IO.userError "WEB_STREAM_COMPLETION"
      running := running.filter (fun active => active.pending.owner.id != id && !active.pending.owner.ancestors.contains id)
      state ← dropDescendants state id
      let content := match result with | .ok content => content | .error error => active.pending.failed error
      let rendered ← (renderContent root prepared options active.pending.fuel active.pending.context
        (id :: active.pending.owner.ancestors) content).run state |>.run
      let (html, updated, error) ← match rendered with
        | .ok (html, updated) => pure (html, updated, match result with | .ok _ => none | .error error => some error)
        | .error error => do
            if !result.isOk then throw <| IO.userError ("WEB_RENDER_" ++ error.code)
            let fallback ← (renderContent root prepared options active.pending.fuel active.pending.context
              (id :: active.pending.owner.ancestors) (active.pending.failed error)).run state |>.run
            let (html, updated) ← IO.ofExcept (fallback.mapError (fun error => "WEB_RENDER_" ++ error.code))
            pure (html, updated, some error)
      state := updated
      let part ← IO.ofExcept ((chunk active.pending.owner html error options).mapError (fun error => "WEB_RENDER_" ++ error.code))
      if part.utf8ByteSize > options.maxChunkBytes then throw <| IO.userError "WEB_RENDER_document-stream-chunk-limit"
      write part
    write "<!--web:stream:done--></body></html>\n"
  finally release

end Web.Server.Native.DocumentStream
