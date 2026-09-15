import Workspace.Types

namespace Web.Examples.Workspace

private def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
private def cls (value : String) : Html.Attribute := attr "class" value
private def node (tag classes : String) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, tag⟩ [cls classes] [] [] children
private def txt (tag classes value : String) : Html Msg := node tag classes [.text value]
private def click (message : Msg) : Html.EventBinding Msg :=
  { eventType := .click, handle := fun _ => some message }
private def svgNode (tag : String) (attributes : List Html.Attribute) (children : List (Html Msg) := []) : Html Msg :=
  .element ⟨.svg, tag⟩ attributes [] [] children
private def path (value : String) : Html Msg := svgNode "path" [attr "d" value]
private def icon (name : String) (size : Nat := 16) : Html Msg :=
  svgNode "svg" [cls "icon", attr "width" (toString size), attr "height" (toString size),
    attr "viewBox" "0 0 24 24", attr "fill" "none", attr "stroke" "currentColor",
    attr "stroke-width" "1.6", attr "stroke-linecap" "round", attr "stroke-linejoin" "round",
    attr "aria-hidden" "true"]
    [path (match name with
      | "overview" => "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"
      | "tasks" => "M9 5h12M9 12h12M9 19h12M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2"
      | "projects" => "M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7z"
      | "activity" => "M3 12h4l3-8 4 16 3-8h4"
      | "search" => "M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15M16 16l5 5"
      | "plus" => "M12 5v14M5 12h14"
      | "chevron" => "m8 10 4 4 4-4"
      | "arrow" => "M5 12h14m-5-5 5 5-5 5"
      | "calendar" => "M4 5h16v16H4zM8 3v4M16 3v4M4 10h16"
      | "check" => "m5 12 4 4L19 6"
      | "clock" => "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2"
      | "flag" => "M5 21V3m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"
      | "board" => "M3 4h5v16H3zM10 4h5v11h-5zM17 4h5v14h-5z"
      | "list" => "M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"
      | "close" => "m6 6 12 12M6 18 18 6"
      | "trash" => "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"
      | "menu" => "M4 6h16M4 12h16M4 18h16"
      | "refresh" => "M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 3l1 3M18 18A8 8 0 0 1 5 15l-1-3"
      | "globe" => "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18"
      | "phone" => "M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1M10 18h4"
      | "layers" => "m12 3 10 6-10 6L2 9l10-6M2 13l10 6 10-6M2 17l10 6 10-6"
      | "warning" => "m12 3 10 18H2L12 3M12 9v5M12 17v1"
      | _ => "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18")]

private def button (classes label : String) (message : Msg) (disabled : Bool := false)
    (symbol : String := "") : Html Msg :=
  .element ⟨.html, "button"⟩ [cls classes, attr "type" "button"] [.disabled disabled]
    [click message] ((if symbol.isEmpty then [] else [icon symbol 14]) ++ [.text label])
private def iconButton (label symbol : String) (message : Msg) (disabled : Bool := false) : Html Msg :=
  .element ⟨.html, "button"⟩ [cls "icon-button", attr "type" "button", attr "aria-label" label,
    attr "title" label] [.disabled disabled] [click message] [icon symbol 15]
private def link (url classes : String) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, "a"⟩ [cls classes, attr "href" url, attr "data-web-route" ""] [] [] children
private def avatarColor (name : String) : String :=
  if name == "Maya" then "rose" else if name == "Alex" then "lilac"
  else if name == "Sam" then "blue" else "mint"
private def initials (name : String) : String :=
  if name == "Maya" then "MC" else if name == "Alex" then "AK" else if name == "Sam" then "SW" else "JL"
private def avatar (name : String) (large : Bool := false) : Html Msg :=
  .element ⟨.html, "span"⟩ [cls ("avatar " ++ avatarColor name ++ if large then " large" else ""),
    attr "title" name, attr "aria-label" name] [] [] [.text (initials name)]
private def avatarStack : Html Msg := node "div" "avatar-stack" (members.map fun name => avatar name)
private def projectColor (id : Nat) : String := if id == 1 then "" else if id == 2 then "mint" else "blue"
private def projectIcon (id : Nat) : String := if id == 1 then "globe" else if id == 2 then "phone" else "layers"
private def statusClass (status : String) : String :=
  if status == "done" then "completed" else if status == "review" then "in-review" else status
private def shortDate (date : String) : String :=
  match date.splitOn "-" with
  | [_, month, day] =>
      let months := ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
      let name := (months[(month.toNat?.getD 1).pred]?).getD month
      name ++ " " ++ toString (day.toNat?.getD 0)
  | _ => "No date"
private def dateLabel (model : Model) (item : WorkItem) : Html Msg :=
  .element ⟨.html, "span"⟩ [cls ("date-label" ++ if overdue model item then " overdue" else ""),
    attr "title" (if item.due.isEmpty then "No due date" else "Due " ++ item.due)] [] [] [.text (shortDate item.due)]
private def priority (value : String) : Html Msg :=
  node "span" ("priority-label " ++ value)
    [node "span" "priority-bars" [node "i" "" [], node "i" "" [], node "i" "" []],
      .text (if value == "high" then "High" else if value == "medium" then "Medium" else "Low")]
private def status (value : String) : Html Msg :=
  node "span" ("status-label " ++ statusClass value)
    [node "span" "pill-dot" [], .text (statusLabel value)]
private def completeButton (model : Model) (item : WorkItem) : Html Msg :=
  .element ⟨.html, "button"⟩ [cls ("task-status-button " ++ statusClass item.status), attr "type" "button",
    attr "aria-label" ((if item.status == "done" then "Reopen " else "Complete ") ++ item.title),
    attr "aria-pressed" (if item.status == "done" then "true" else "false")]
    [.disabled model.busy] [click (.toggleComplete item.id)]
    (if item.status == "done" then [icon "check" 11] else [])
private def taskTitle (item : WorkItem) : Html Msg :=
  .element ⟨.html, "button"⟩ [cls ("task-title-button" ++ if item.status == "done" then " completed" else ""),
    attr "type" "button", attr "data-task-id" (toString item.id)] [] [click (.openTask item.id)] [.text item.title]

private def sidebar (model : Model) : Html Msg :=
  let menuItem := fun url symbol label count =>
    link url ("nav-item" ++ if model.path == url then " active" else "")
      ([icon symbol 17, .text label] ++ (if count == "" then [] else [txt "span" "nav-count" count]))
  node "aside" ("sidebar" ++ if model.sidebarOpen then " open" else "") [
    node "div" "brand" [node "span" "brand-mark" [], .text "harbor"],
    node "div" "workspace-label" [txt "span" "workspace-avatar" "S",
      node "div" "" [.text "Studio workspace", txt "small" "" "A little room for big ideas"]],
    txt "p" "sidebar-section-label" "Workspace",
    .element ⟨.html, "nav"⟩ [cls "sidebar-nav", attr "aria-label" "Main navigation"] [] [] [
      menuItem "/" "overview" "Overview" "",
      menuItem "/tasks" "tasks" "My tasks" (toString ((model.workspace.items.filter fun item => item.assignee == "Maya" && item.status != "done").length)),
      menuItem "/projects" "projects" "Projects" "",
      menuItem "/activity" "activity" "Activity" ""],
    node "div" "sidebar-projects" [txt "p" "sidebar-section-label" "Your projects",
      .element ⟨.html, "nav"⟩ [cls "sidebar-nav", attr "aria-label" "Projects"] [] []
        (projects.map fun project =>
          link ("/projects/" ++ toString project.1)
            ("nav-item" ++ if activeProject model.path == some project.1 then " active" else "")
            [node "span" ("project-dot " ++ projectColor project.1) [], .text project.2.1])],
    node "div" "sidebar-spacer" [],
    node "div" "sidebar-note" [txt "strong" "" "Good work happens together.",
      .text "One shared place for your team's next great idea."],
    node "div" "profile" [avatar "Maya" true,
      node "div" "" [txt "div" "profile-name" "Maya Chen", txt "div" "profile-role" "Product designer"]]]

private def topbar (model : Model) : Html Msg :=
  node "header" "topbar" [
    .element ⟨.html, "button"⟩ [cls "icon-button mobile-menu", attr "type" "button",
      attr "aria-label" (if model.sidebarOpen then "Close navigation" else "Open navigation"), attr "aria-expanded" (if model.sidebarOpen then "true" else "false")]
      [] [click .toggleSidebar] [icon "menu" 19],
    node "div" "breadcrumb" [icon "projects" 13, .text "Workspace", txt "span" "breadcrumb-separator" "/",
      txt "strong" "" (pageTitle model.path)],
    node "div" "header-spacer" [],
    node "div" "search-box" [icon "search" 16,
      Forms.textInput { identity := "global-search", state := model.query, handle := some ∘ .searchInput }
        [attr "id" "global-search", attr "type" "search", attr "aria-label" "Search tasks",
          attr "placeholder" "Search tasks...", attr "autocomplete" "off"],
      txt "span" "shortcut" "⌘ K"],
    iconButton "Refresh workspace" "refresh" .reload model.busy,
    button "btn btn-primary" "New task" .newTask (!model.loaded || model.busy) "plus"]

private def pageDescription (model : Model) : String :=
  match activeProject model.path with
  | some id => projectDescription id
  | none => if model.path == "/" then "A little clarity for the day ahead. Here's where things stand."
      else if model.path == "/tasks" then "Your work, your focus. Make room for what matters."
      else if model.path == "/projects" then "Big ideas become real, one thoughtful step at a time."
      else if model.path == "/activity" then "Keep up with the small steps that move your team forward."
      else "This page isn't part of your workspace."
private def heading (model : Model) : Html Msg :=
  node "div" "page-heading" [
    node "div" "" [txt "p" "eyebrow" (if model.path == "/" then "Your workspace, at a glance" else "Studio workspace"),
      .element ⟨.html, "h1"⟩ [attr "id" "page-title"] [.tabIndex (-1)] []
        [.text (if model.path == "/" then "Let's make good things happen." else pageTitle model.path)],
      txt "p" "page-description" (pageDescription model),
      node "div" "project-meta" [
        node "span" (if (pageItems model).any (overdue model) then "pill amber" else "pill green")
          [node "span" "pill-dot" [], .text (if (pageItems model).any (overdue model) then "Needs attention" else "On track")],
        node "span" "meta-divider" [],
        node "span" "pill neutral" [icon "calendar" 11, .text (shortDate model.today)],
        txt "span" "meta-label" (if (activeProject model.path).isSome then "Product & design" else "A shared team space")]],
    node "div" "heading-actions" [avatarStack, txt "span" "member-count" "4 teammates"]]

private def stats (model : Model) : Html Msg :=
  let items := pageItems model
  let complete := (items.filter (·.status == "done")).length
  let progressing := (items.filter fun item => item.status == "in-progress" || item.status == "review").length
  let late := (items.filter (overdue model)).length
  let card := fun label symbol count detail good => node "div" "stat-card" [
    node "div" "stat-top" [.text label, node "span" "stat-icon" [icon symbol 15]],
    node "div" "stat-value" [.text (toString count), txt "span" ("stat-detail" ++ if good then " green" else "") detail]]
  node "section" "stats-grid" [
    card "Total tasks" "tasks" items.length "Every detail counts" false,
    card "In progress" "clock" progressing "Moving things forward" false,
    card "Completed" "check" complete (toString (if items.isEmpty then 0 else complete * 100 / items.length) ++ "% of all tasks") true,
    card "Overdue" "flag" late (if late == 0 then "Looking good" else "A little attention needed") (late == 0)]

private def selectControl (id label value : String) (options : List (String × String))
    (message : String → Msg) (classes : String := "") (disabled : Bool := false) : Html Msg :=
  .element ⟨.html, "select"⟩ [attr "id" id, attr "aria-label" label, cls classes]
    [.value value, .disabled disabled]
    [{ eventType := .change, handle := fun input => some (message input.value) }]
    (options.map fun option => .element ⟨.html, "option"⟩ [attr "value" option.1]
      [.selected (option.1 == value)] [] [.text option.2])
private def filterSelect (id label value : String) (options : List (String × String))
    (message : String → Msg) : Html Msg :=
  node "div" "filter-control" [selectControl id label value options message,
    node "span" "select-chevron" [icon "chevron" 11]]
private def toolbar (model : Model) (count : Nat) : Html Msg :=
  node "div" "task-toolbar" [
    node "div" "layout-switch" [
      .element ⟨.html, "button"⟩ [attr "type" "button", cls (if model.layout == "list" then "active" else ""),
        attr "aria-label" "List view", attr "aria-pressed" (if model.layout == "list" then "true" else "false")]
        [] [click (.setLayout "list")] [icon "list" 12, .text "List"],
      .element ⟨.html, "button"⟩ [attr "type" "button", cls (if model.layout == "board" then "active" else ""),
        attr "aria-label" "Board view", attr "aria-pressed" (if model.layout == "board" then "true" else "false")]
        [] [click (.setLayout "board")] [icon "board" 12, .text "Board"]],
    node "span" "toolbar-divider" [],
    filterSelect "filter-status" "Filter by status" model.statusFilter (("all", "All statuses") :: statusOptions) .setStatusFilter,
    filterSelect "filter-priority" "Filter by priority" model.priorityFilter (("all", "Priority") :: priorityOptions) .setPriorityFilter,
    filterSelect "filter-assignee" "Filter by assignee" model.assigneeFilter
      (("all", "Assignee") :: members.map fun member => (member, member)) .setAssigneeFilter,
    node "div" "toolbar-spacer" [],
    txt "span" "result-count" (toString count ++ " tasks"),
    filterSelect "sort-tasks" "Sort tasks" model.sort [("recent", "Latest first"), ("due", "Due date"), ("priority", "Priority")] .setSort]

private def taskRow (model : Model) (item : WorkItem) : Html Msg :=
  .element ⟨.html, "tr"⟩ [attr "data-task-row" (toString item.id)] [] [] [
    node "td" "task-name-cell" [node "div" "task-name-content" [completeButton model item,
      node "div" "" [taskTitle item, txt "div" "task-subtitle" (projectName item.project)]]],
    node "td" "" [status item.status],
    node "td" "" [priority item.priority],
    node "td" "" [node "span" "assignee-cell" [avatar item.assignee, txt "span" "assignee-name" item.assignee]],
    node "td" "" [dateLabel model item],
    node "td" "" [iconButton ("Delete " ++ item.title) "trash" (.requestDelete item.id) model.busy]]
private def taskTable (model : Model) (items : List WorkItem) : Html Msg :=
  node "div" "table-scroll" [node "table" "task-table" [
    .element ⟨.html, "colgroup"⟩ [] [] []
      ((["col-task", "col-status", "col-priority", "col-assignee", "col-due", "col-actions"] : List String).map fun name =>
        .element ⟨.html, "col"⟩ [cls name] [] [] []),
    node "thead" "" [node "tr" "" [txt "th" "" "Task name", txt "th" "" "Status", txt "th" "" "Priority",
      txt "th" "" "Assignee", txt "th" "" "Due date", node "th" "" [txt "span" "sr-only" "Actions"]]],
    node "tbody" "" [.keyed "task-rows" (items.map fun item => (toString item.id, taskRow model item))]]]
private def boardCard (model : Model) (item : WorkItem) : Html Msg :=
  .element ⟨.html, "article"⟩ [cls "board-card", attr "data-task-row" (toString item.id)] [] [] [
    txt "div" "task-subtitle" (projectName item.project), taskTitle item,
    node "div" "board-card-bottom" [priority item.priority, avatar item.assignee],
    node "div" "board-card-actions" [completeButton model item, dateLabel model item,
      iconButton ("Delete " ++ item.title) "trash" (.requestDelete item.id) model.busy]]
private def taskBoard (model : Model) (items : List WorkItem) : Html Msg :=
  node "div" "board" (statusOptions.map fun option =>
    let matching := items.filter (·.status == option.1)
    node "section" "board-column" [
      node "div" "board-heading" [status option.1, txt "span" "board-count" (toString matching.length)],
      .keyed ("board-" ++ option.1) (matching.map fun item => (toString item.id, boardCard model item))])
private def emptyTasks : Html Msg :=
  node "div" "empty-state" [icon "search" 30, txt "h3" "" "A little breathing room.",
    txt "p" "" "No tasks match these filters. Try a different search or start something new.",
    button "btn" "Clear filters" .clearFilters]
private def taskPanel (model : Model) : Html Msg :=
  let items := filteredItems model
  node "section" "task-panel" [toolbar model items.length,
    if items.isEmpty then emptyTasks else if model.layout == "board" then taskBoard model items else taskTable model items,
    node "div" "task-footer" [button "text-button" "Add a task" .newTask model.busy "plus",
      txt "span" "" ("Showing " ++ toString items.length ++ " of " ++ toString (pageItems model).length ++ " tasks")]]

private def projectCard (model : Model) (id : Nat) : Html Msg :=
  let items := model.workspace.items.filter (·.project == id)
  let complete := (items.filter (·.status == "done")).length
  let percent := if items.isEmpty then 0 else complete * 100 / items.length
  let due := (items.filter fun item => !item.due.isEmpty).mergeSort (fun a b => a.due ≥ b.due)
  let finalDate := ((due.head?).map (·.due)).getD ""
  link ("/projects/" ++ toString id) "project-card" [
    node "div" "project-card-top" [node "span" ("project-card-icon " ++ projectColor id) [icon (projectIcon id) 18],
      node "span" "pill green" [node "span" "pill-dot" [], .text "Active"]],
    txt "h3" "" (projectName id), txt "p" "" (projectDescription id),
    node "div" "project-progress-meta" [txt "span" "" (toString complete ++ " / " ++ toString items.length ++ " tasks"),
      txt "span" "" (toString percent ++ "%")],
    .element ⟨.html, "progress"⟩ [cls "progress-track", attr "max" "100", attr "value" (toString percent),
      attr "aria-label" (projectName id ++ " completion")] [] [] [.text (toString percent ++ "%")],
    node "div" "project-card-footer" [avatarStack,
      node "span" "date-label" [icon "calendar" 11, .text (shortDate finalDate)]]]
private def projectGrid (model : Model) : Html Msg := node "div" "project-grid" (projects.map fun project => projectCard model project.1)
private def sectionHeading (title subtitle : String) (more : Option (String × String) := none) : Html Msg :=
  node "div" "section-heading" [node "div" "" [txt "h2" "" title, if subtitle.isEmpty then .fragment [] else txt "p" "" subtitle],
    match more with
    | some (url, label) => link url "text-button" [.text label, icon "arrow" 13]
    | none => .fragment []]
private def activityList (model : Model) (limit : Nat := 30) : Html Msg :=
  node "section" "activity-panel" [.keyed "activity-items" ((model.workspace.activity.take limit).map fun entry =>
    (toString entry.id, node "div" "activity-item" [avatar (if entry.id == 0 then "Alex" else "Maya"),
      node "div" "" [txt "div" "activity-copy" entry.text,
        txt "div" "activity-time" (if entry.id == 0 then "Studio workspace" else "Workspace update " ++ toString entry.id)]]))]
private def pageBody (model : Model) : Html Msg :=
  if !validPath model.path then
    node "div" "empty-state" [icon "projects" 30, txt "h3" "" "This page took a wrong turn.",
      txt "p" "" "Head back to your workspace to find your projects and tasks.",
      button "btn btn-primary" "Back to overview" (.navigate "/")]
  else if !model.loaded then
    node "div" "loading-state" [node "span" "spinner" [], .text "Opening your workspace..."]
  else if model.path == "/projects" then projectGrid model
  else if model.path == "/activity" then activityList model
  else if model.path == "/" && (editingText model.query).isEmpty then
    .fragment [stats model,
      sectionHeading "Your projects" "A shared direction. A clear next step." (some ("/projects", "View all projects")),
      projectGrid model,
      sectionHeading "Workspace tasks" "The details that bring it all together." (some ("/tasks", "See my tasks")),
      taskPanel model,
      sectionHeading "Recent activity" "Good things are taking shape." (some ("/activity", "View activity")),
      activityList model 4]
  else .fragment [stats model, taskPanel model]

private def fieldLabel (id label : String) : Html Msg :=
  .element ⟨.html, "label"⟩ [attr "for" id] [] [] [.text label]
private def selectField (id label value : String) (options : List (String × String))
    (message : String → Msg) (busy : Bool) : Html Msg :=
  node "div" "field" [fieldLabel id label, selectControl id label value options message "" busy]
private def editorView (model : Model) (editor : Editor) : Html Msg :=
  .element ⟨.html, "div"⟩ [cls "drawer-overlay"] [] [] [
    .element ⟨.html, "section"⟩ [cls "drawer", attr "role" "dialog", attr "aria-modal" "true",
      attr "aria-labelledby" "editor-heading", attr "data-dialog" "editor"] [.tabIndex (-1)]
      [{ eventType := .keyDown, handle := fun event => if event.key == "Escape" then some .cancelEditor else none }] [
      node "div" "drawer-header" [node "div" "" [
        .element ⟨.html, "h2"⟩ [attr "id" "editor-heading"] [] [] [.text (if editor.isNew then "A new task, a fresh start." else "The details matter.")],
        txt "p" "" (if editor.isNew then "Give your next idea a little direction." else "Make room for the next step forward.")],
        iconButton "Close task editor" "close" .cancelEditor model.busy],
      Forms.form ⟨"task-editor", .intercept, (fun input => match input with | .submit _ => some .save | _ => none), false⟩
        [cls "drawer-form"] [
        node "div" "drawer-fields" [
          if editor.error.isEmpty then .fragment [] else
            .element ⟨.html, "div"⟩ [cls "form-error", attr "role" "alert"] [] [] [.text editor.error],
          if model.error.isEmpty then .fragment [] else
            .element ⟨.html, "div"⟩ [cls "form-error", attr "role" "alert"] [] []
              [.text model.error, if editor.createUncertain then .fragment []
                else button "text-button" "Refresh workspace" .reload model.busy],
          if editor.createUncertain then
            .element ⟨.html, "div"⟩ [cls "form-error", attr "role" "alert"] [] []
              ([.text "The earlier save may have succeeded. Refresh to check the workspace before creating another task.",
                node "div" "" [button "text-button" "Refresh workspace" .reload model.busy]] ++
                ((model.workspace.items.filter fun item => item.project == editor.item.project &&
                  item.title == (editingText editor.title).trimAscii.toString).take 3).map fun item =>
                  node "div" "" [button "text-button" ("Open matching task: " ++ item.title) (.openTask item.id) model.busy])
          else .fragment [],
          node "div" "field" [fieldLabel "task-title" "Task title",
            Forms.textInput { identity := "task-title", state := editor.title, handle := some ∘ .editTitle }
              [attr "id" "task-title", attr "name" "title", attr "placeholder" "What would you like to work on?",
                attr "autocomplete" "off", attr "maxlength" "120", .boolean ⟨none, "required"⟩ true] [.disabled model.busy]],
          node "div" "field" [fieldLabel "task-description" "Description",
            Forms.textArea { identity := "task-description", state := editor.description, handle := some ∘ .editDescription }
              [attr "id" "task-description", attr "name" "description", attr "placeholder" "A little context goes a long way...",
                attr "maxlength" "2000"] [.disabled model.busy]],
          selectField "task-project" "Project" (toString editor.item.project)
            (projects.map fun project => (toString project.1, project.2.1)) .editProject model.busy,
          node "div" "field-row" [
            selectField "task-status" "Status" editor.item.status statusOptions .editStatus model.busy,
            selectField "task-priority" "Priority" editor.item.priority priorityOptions .editPriority model.busy],
          node "div" "field-row" [
            selectField "task-assignee" "Assignee" editor.item.assignee (members.map fun member => (member, member)) .editAssignee model.busy,
            node "div" "field" [fieldLabel "task-due" "Due date",
              Forms.textInput { identity := "task-due", state := editor.due, handle := some ∘ .editDue }
                [attr "id" "task-due", attr "name" "due", attr "type" "date"] [.disabled model.busy]]]],
        node "div" "drawer-footer" [
          if editor.isNew then .fragment [] else button "btn btn-danger" "Delete" (.requestDelete editor.item.id) model.busy "trash",
          button "btn" "Cancel" .cancelEditor model.busy,
          .element ⟨.html, "button"⟩ [cls "btn btn-primary", attr "type" "submit"] [.disabled model.busy] []
            [.text (if model.busy then "Saving..." else if editor.isNew then
              (if editor.createUncertain then "Create another task" else "Create task") else "Save changes")]]]]]
private def deleteView (model : Model) (item : WorkItem) : Html Msg :=
  .element ⟨.html, "div"⟩ [cls "confirm-overlay"] [] [] [
    .element ⟨.html, "section"⟩ [cls "confirm-dialog", attr "role" "alertdialog", attr "aria-modal" "true",
      attr "aria-labelledby" "delete-heading", attr "aria-describedby" "delete-description", attr "data-dialog" "delete"]
      [.tabIndex (-1)] [{ eventType := .keyDown, handle := fun event => if event.key == "Escape" then some .cancelDelete else none }] [
      icon "trash" 23, .element ⟨.html, "h2"⟩ [attr "id" "delete-heading"] [] [] [.text "Delete this task?"],
      .element ⟨.html, "p"⟩ [attr "id" "delete-description"] [] [] [.text ("“" ++ item.title ++ "” will leave this workspace. You can undo this after deleting.")],
      if model.error.isEmpty then .fragment [] else
        .element ⟨.html, "div"⟩ [cls "form-error", attr "role" "alert"] [] []
          [.text model.error, button "text-button" "Refresh workspace" .reload model.busy],
      node "div" "confirm-actions" [button "btn" "Keep task" .cancelDelete model.busy,
        button "btn btn-danger" (if model.busy then "Deleting..." else "Delete task") .confirmDelete model.busy]]]
private def noticeView (model : Model) : Html Msg :=
  if model.notice.isEmpty then .fragment [] else
    .element ⟨.html, "div"⟩ [cls "toast", attr "role" "status", attr "aria-live" "polite"] [] [] [
      icon "check" 16, .text model.notice,
      if model.undo.isSome then button "text-button" "Undo" .undoDelete model.busy else .fragment [],
      iconButton "Dismiss notification" "close" .dismissNotice]

def view (model : Model) : Html Msg :=
  node "div" "app-shell" [sidebar model,
    .element ⟨.html, "button"⟩ [cls "mobile-backdrop", attr "type" "button", attr "aria-label" "Close navigation"]
      [] [click .toggleSidebar] [],
    node "div" "workspace-main" [topbar model,
      .element ⟨.html, "main"⟩ [cls "content", attr "id" "main-content"] [] [] [heading model,
        if model.error.isEmpty then .fragment [] else
          .element ⟨.html, "div"⟩ [cls "error-banner", attr "role" "alert"] [] [] [icon "warning" 17,
            .text model.error, button "btn" "Refresh workspace" .reload model.busy],
        pageBody model]],
    .conditional "task-editor-visible" model.editor.isSome
      (match model.editor with | some editor => editorView model editor | none => .fragment []) (.fragment []),
    .conditional "task-delete-visible" model.deleteCandidate.isSome
      (match model.deleteCandidate with | some item => deleteView model item | none => .fragment []) (.fragment []),
    noticeView model]

end Web.Examples.Workspace
