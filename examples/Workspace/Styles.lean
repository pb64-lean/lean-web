import Css.Css

open Web.Css

namespace Web.Examples.Workspace

private def c (name : String) : Selector := (.named name : ClassName).selector

private def sidebarColor : Color := (Variable.named "--sidebar" : Variable Color).reference
private def tealColor : Color := (Variable.named "--teal" : Variable Color).reference
private def lineColor : Color := (Variable.named "--line" : Variable Color).reference

private def foundationStyles : Stylesheet := [
  rule (.pseudo "root") [
    colorScheme .light,
    fontFamily #[.named "Inter", .named "-apple-system", .named "BlinkMacSystemFont", .named "Segoe UI", .generic .sansSerif],
    fontSize (px 14),
    fontSynthesis .none,
    color (hexColor "263331"),
    background (hexColor "f8f9f7"),
    customProperty (.named "--ink") (hexColor "25322e"),
    customProperty (.named "--muted") (hexColor "7c8680"),
    customProperty (.named "--line") (hexColor "e8ebe5"),
    customProperty (.named "--teal") (hexColor "25816d"),
    customProperty (.named "--sidebar") (hexColor "23332e")
  ],
  rule .universal [
    boxSizing .borderBox
  ],
  rule (.type "body") [
    margin (all (px 0))
  ],
  .style [(.type "button"), (.type "input"), (.type "select"), (.type "textarea")] [
    cssWide font .inherit
  ],
  .style [(.type "button"), (.type "a"), (.type "input"), (.type "select"), (.type "textarea")] [
    extension "-webkit-tap-highlight-color" (toValue transparent)
  ],
  rule (.type "button") [
    cursor .pointer
  ],
  rule (.compound [(.type "button"), (.pseudo "disabled")]) [
    cursor .wait,
    opacity 0.55
  ],
  rule (.type "a") [
    cssWide color .inherit,
    textDecoration .none
  ],
  .style [(.type "button"), (.type "input"), (.type "select"), (.type "textarea")] [
    outline .none
  ],
  rule (.pseudo "focus-visible") [
    outline (stroke (px 3) .solid (hexColor "83beae")),
    outlineOffset (px 3)
  ],
  rule (.type "button") [
    cssWide color .inherit
  ],
  rule (.type "svg") [
    display .block,
    flexShrink 0
  ],
  rule (.descendant (.type "button") (.type "svg")) [
    pointerEvents .none
  ],
  rule (c "sr-only") [
    position .absolute,
    width (px 1),
    height (px 1),
    padding (all (px 0)),
    margin (all (px (-1))),
    overflow .hidden,
    clip (clipRect (px 0) (px 0) (px 0) (px 0)),
    whiteSpace .nowrap,
    border (stroke (px 0) .none currentColor)
  ],
  rule (c "app-shell") [
    minHeight (vh 100)
  ]
]

private def navigationStyles : Stylesheet := [
  rule (c "sidebar") [
    width (px 236),
    background sidebarColor,
    color (hexColor "bbc7bf"),
    position .fixed,
    inset (edges (px 0) .auto (px 0) (px 0)),
    display .flex,
    flexDirection .column,
    padding (sides (px 34) (px 17) (px 19)),
    zIndex 20
  ],
  rule (c "brand") [
    display .flex,
    alignItems .center,
    gap (px 11),
    padding (axes (px 0) (px 14)),
    marginBottom (px 43),
    color white,
    fontSize (px 26),
    letterSpacing (px (-1)),
    fontWeight 660
  ],
  rule (c "brand-mark") [
    width (px 28),
    height (px 29),
    position .relative,
    display .block
  ],
  .style [(.compound [(c "brand-mark"), (.pseudoElement "before")]), (.compound [(c "brand-mark"), (.pseudoElement "after")])] [
    content "",
    background (hexColor "92cfb4"),
    position .absolute,
    width (px 10),
    borderRadius (px 3),
    transform #[.skewY (deg (-21))]
  ],
  rule (.compound [(c "brand-mark"), (.pseudoElement "before")]) [
    height (px 29),
    left (px 0),
    top (px 0)
  ],
  rule (.compound [(c "brand-mark"), (.pseudoElement "after")]) [
    height (px 22),
    left (px 15),
    top (px 5)
  ],
  rule (c "workspace-label") [
    display .flex,
    alignItems .center,
    gap (px 10),
    border (stroke (px 1) .solid (hexColor "45534d")),
    borderRadius (px 8),
    margin (sides (px 0) (px 3) (px 29)),
    padding (all (px 11)),
    color (hexColor "edf1ed"),
    fontSize (px 12),
    fontWeight 550
  ],
  rule (.descendant (c "workspace-label") (c "workspace-avatar")) [
    width (px 25),
    height (px 25),
    background (hexColor "cedacd"),
    color (hexColor "344739"),
    display .grid,
    placeItems .center,
    borderRadius (px 5),
    fontSize (px 12),
    fontWeight 700
  ],
  rule (.descendant (c "workspace-label") (.type "small")) [
    display .block,
    fontSize (px 10),
    color (hexColor "8c9d91"),
    fontWeight 400,
    marginTop (px 2)
  ],
  rule (c "sidebar-section-label") [
    textTransform .uppercase,
    fontSize (px 9),
    fontWeight 650,
    letterSpacing (px 1.4),
    color (hexColor "85988a"),
    padding (axes (px 0) (px 16)),
    margin (sides (px 8) (px 0) (px 12))
  ],
  rule (c "sidebar-nav") [
    display .flex,
    flexDirection .column,
    gap (px 4)
  ],
  rule (c "nav-item") [
    width (percent 100),
    border (stroke (px 0) .none currentColor),
    background transparent,
    color (hexColor "b8c4bc"),
    display .flex,
    alignItems .center,
    textAlign .left,
    gap (px 12),
    padding (axes (px 12) (px 15)),
    borderRadius (px 6),
    fontSize (px 12),
    lineHeight (px 17)
  ],
  rule (.compound [(c "nav-item"), (.pseudo "hover")]) [
    background (hexColor "2b3d34"),
    color (hexColor "fff")
  ],
  rule (.compound [(c "nav-item"), (c "active")]) [
    background (hexColor "3a4d40"),
    color (hexColor "ecf2e9")
  ],
  rule (.descendant (c "nav-item") (c "nav-count")) [
    marginLeft .auto,
    fontSize (px 10),
    color (hexColor "c2d4bb"),
    border (stroke (px 1) .solid (hexColor "67765f")),
    borderRadius (px 4),
    padding (axes (px 0) (px 5))
  ],
  rule (c "sidebar-projects") [
    marginTop (px 31)
  ],
  rule (c "project-dot") [
    width (px 7),
    height (px 7),
    borderRadius (px 2),
    background (hexColor "bfa6d6"),
    margin (axes (px 0) (px 5)),
    flexShrink 0
  ],
  rule (.compound [(c "project-dot"), (c "mint")]) [
    background (hexColor "95c3a4")
  ],
  rule (.compound [(c "project-dot"), (c "blue")]) [
    background (hexColor "8badd2")
  ],
  rule (.compound [(c "project-dot"), (c "peach")]) [
    background (hexColor "d6ab84")
  ],
  rule (c "sidebar-spacer") [
    flex 1,
    minHeight (px 50)
  ],
  rule (c "sidebar-note") [
    padding (axes (px 17) (px 14)),
    background (hexColor "2c3f34"),
    border (stroke (px 1) .solid (hexColor "3b4e40")),
    borderRadius (px 8),
    fontSize (px 11),
    color (hexColor "a6b6a8"),
    lineHeight 1.6,
    margin (axes (px 22) (px 3))
  ],
  rule (.descendant (c "sidebar-note") (.type "strong")) [
    display .block,
    color (hexColor "d9e4d7"),
    fontSize (px 12),
    marginBottom (px 4),
    fontWeight 500
  ],
  rule (c "profile") [
    display .flex,
    alignItems .center,
    gap (px 10),
    padding (sides (px 14) (px 8) (px 0)),
    borderTop (stroke (px 1) .solid (hexColor "405144"))
  ],
  rule (.descendant (c "profile") (c "profile-name")) [
    fontSize (px 12),
    color (hexColor "e1e9dd"),
    fontWeight 500
  ],
  rule (.descendant (c "profile") (c "profile-role")) [
    fontSize (px 10),
    color (hexColor "91a08f"),
    marginTop (px 4)
  ],
  rule (.descendant (c "profile") (c "icon")) [
    marginLeft .auto,
    color (hexColor "90a18f")
  ]
]

private def headerStyles : Stylesheet := [
  rule (c "workspace-main") [
    marginLeft (px 236),
    minHeight (vh 100)
  ],
  rule (c "topbar") [
    height (px 81),
    borderBottom (stroke (px 1) .solid lineColor),
    display .flex,
    alignItems .center,
    gap (px 20),
    padding (axes (px 0) (px 43)),
    background (hexColor "fff")
  ],
  rule (c "breadcrumb") [
    display .flex,
    gap (px 11),
    alignItems .center,
    fontSize (px 11),
    color (hexColor "949c96"),
    whiteSpace .nowrap
  ],
  rule (.descendant (c "breadcrumb") (.type "strong")) [
    color (hexColor "4d5c52"),
    fontWeight 500
  ],
  rule (c "breadcrumb-separator") [
    color (hexColor "c8cec7")
  ],
  rule (c "header-spacer") [
    flex 1
  ],
  rule (c "search-box") [
    display .flex,
    alignItems .center,
    gap (px 9),
    width (px 225),
    color (hexColor "a0aaa2")
  ],
  rule (.descendant (c "search-box") (.type "input")) [
    width (percent 100),
    border (stroke (px 0) .none currentColor),
    padding (axes (px 9) (px 0)),
    color (hexColor "42554b"),
    background transparent,
    fontSize (px 11)
  ],
  rule (.descendant (c "search-box") (.compound [(.type "input"), (.pseudoElement "placeholder")])) [
    color (hexColor "a0a8a1")
  ],
  rule (c "shortcut") [
    border (stroke (px 1) .solid (hexColor "e4e8e2")),
    borderRadius (px 4),
    fontSize (px 9),
    padding (axes (px 3) (px 5)),
    whiteSpace .nowrap
  ],
  rule (c "btn") [
    border (stroke (px 1) .solid (hexColor "dfe5dc")),
    borderRadius (px 6),
    background (hexColor "fff"),
    display .inlineFlex,
    alignItems .center,
    justifyContent .center,
    gap (px 7),
    padding (axes (px 9) (px 13)),
    fontSize (px 11),
    fontWeight 550,
    lineHeight (px 17),
    minHeight (px 36),
    whiteSpace .nowrap
  ],
  rule (.compound [(c "btn"), (.pseudo "hover")]) [
    background (hexColor "f3f6f1"),
    borderColor (hexColor "c8d4c9")
  ],
  rule (c "btn-primary") [
    color white,
    background tealColor,
    borderColor tealColor
  ],
  rule (.compound [(c "btn-primary"), (.pseudo "hover")]) [
    background (hexColor "1b6c59"),
    borderColor (hexColor "1b6c59")
  ],
  rule (c "btn-danger") [
    color (hexColor "b84f48"),
    background (hexColor "fff7f4"),
    borderColor (hexColor "f0d6cf")
  ],
  rule (.compound [(c "btn-danger"), (.pseudo "hover")]) [
    background (hexColor "fcece6"),
    borderColor (hexColor "e9c1b6")
  ],
  rule (c "btn-quiet") [
    background transparent,
    borderColor transparent,
    color (hexColor "778678")
  ],
  rule (c "icon-button") [
    width (px 32),
    height (px 32),
    border (stroke (px 1) .solid transparent),
    borderRadius (px 6),
    background transparent,
    display .inlineFlex,
    alignItems .center,
    justifyContent .center,
    color (hexColor "829086")
  ],
  rule (.compound [(c "icon-button"), (.pseudo "hover")]) [
    background (hexColor "eff3ed"),
    color (hexColor "3f6451")
  ],
  rule (c "mobile-menu") [
    display .none
  ]
]

private def headingStyles : Stylesheet := [
  rule (c "content") [
    padding (sides (px 37) (px 43) (px 45)),
    maxWidth (px 1590),
    margin (axes (px 0) .auto)
  ],
  rule (c "page-heading") [
    display .flex,
    justifyContent .spaceBetween,
    alignItems .flexStart,
    gap (px 25),
    marginBottom (px 28)
  ],
  rule (c "eyebrow") [
    color (hexColor "8f9d91"),
    fontSize (px 10),
    fontWeight 550,
    letterSpacing (px 1.3),
    textTransform .uppercase,
    margin (sides (px 0) (px 0) (px 11))
  ],
  rule (.type "h1") [
    fontSize (px 28),
    fontWeight 600,
    letterSpacing (px (-0.9)),
    color (hexColor "283b30"),
    margin (sides (px 0) (px 0) (px 11)),
    lineHeight 1.3
  ],
  rule (c "page-description") [
    fontSize (px 12),
    color (hexColor "89948a"),
    margin (all (px 0)),
    lineHeight 1.7
  ],
  rule (c "heading-actions") [
    display .flex,
    alignItems .center,
    gap (px 11),
    marginTop (px 10)
  ],
  rule (c "avatar-stack") [
    display .flex,
    paddingLeft (px 7)
  ],
  rule (.descendant (c "avatar-stack") (c "avatar")) [
    marginLeft (px (-7)),
    border (stroke (px 2) .solid (hexColor "f8f9f7"))
  ],
  rule (c "avatar") [
    display .inlineFlex,
    alignItems .center,
    justifyContent .center,
    width (px 28),
    height (px 28),
    borderRadius (percent 50),
    fontSize (px 9),
    fontWeight 600,
    letterSpacing (px (-0.2)),
    flexShrink 0,
    background (hexColor "e4e9db"),
    color (hexColor "6d795f")
  ],
  rule (.compound [(c "avatar"), (c "lilac")]) [
    background (hexColor "e9e0ef"),
    color (hexColor "8c6e9e")
  ],
  rule (.compound [(c "avatar"), (c "rose")]) [
    background (hexColor "f2e1d9"),
    color (hexColor "ac7c64")
  ],
  rule (.compound [(c "avatar"), (c "blue")]) [
    background (hexColor "dbe6ec"),
    color (hexColor "6a899c")
  ],
  rule (.compound [(c "avatar"), (c "mint")]) [
    background (hexColor "dfebe0"),
    color (hexColor "6e9771")
  ],
  rule (.compound [(c "avatar"), (c "sand")]) [
    background (hexColor "eae4d6"),
    color (hexColor "968361")
  ],
  rule (.compound [(c "avatar"), (c "large")]) [
    width (px 35),
    height (px 35),
    fontSize (px 11)
  ],
  rule (c "member-count") [
    fontSize (px 10),
    color (hexColor "96a091"),
    marginLeft (px 1),
    whiteSpace .nowrap
  ],
  rule (c "project-meta") [
    display .flex,
    alignItems .center,
    gap (px 10),
    marginTop (px 17)
  ],
  rule (c "pill") [
    display .inlineFlex,
    alignItems .center,
    gap (px 5),
    fontSize (px 10),
    lineHeight (px 16),
    padding (axes (px 3) (px 8)),
    borderRadius (px 4),
    fontWeight 500
  ],
  rule (.compound [(c "pill"), (c "green")]) [
    color (hexColor "659b77"),
    background (hexColor "e8f0e5")
  ],
  rule (.compound [(c "pill"), (c "neutral")]) [
    color (hexColor "929d90"),
    background (hexColor "edf0ea")
  ],
  rule (.compound [(c "pill"), (c "purple")]) [
    color (hexColor "9180a7"),
    background (hexColor "eeebf3")
  ],
  rule (.compound [(c "pill"), (c "amber")]) [
    color (hexColor "b29863"),
    background (hexColor "f4f0e4")
  ],
  rule (c "pill-dot") [
    width (px 5),
    height (px 5),
    background currentColor,
    borderRadius (percent 50)
  ],
  rule (c "meta-divider") [
    width (px 1),
    height (px 13),
    background (hexColor "e0e5dd")
  ],
  rule (c "meta-label") [
    fontSize (px 10),
    color (hexColor "92a08e")
  ]
]

private def summaryStyles : Stylesheet := [
  rule (c "stats-grid") [
    display .grid,
    gridTemplateColumns (repeatTracks 4 #[fr 1]),
    gap (px 17),
    marginBottom (px 31)
  ],
  rule (c "stat-card") [
    border (stroke (px 1) .solid lineColor),
    borderRadius (px 8),
    padding (sides (px 17) (px 20) (px 16)),
    background (hexColor "fff")
  ],
  rule (c "stat-top") [
    display .flex,
    alignItems .center,
    justifyContent .spaceBetween,
    fontSize (px 10),
    color (hexColor "929d92")
  ],
  rule (c "stat-icon") [
    color (hexColor "a9b4a5")
  ],
  rule (c "stat-value") [
    fontSize (px 27),
    fontWeight 550,
    color (hexColor "344936"),
    letterSpacing (px (-0.8)),
    marginTop (px 9),
    display .flex,
    alignItems .baseline,
    gap (px 12)
  ],
  rule (c "stat-detail") [
    fontSize (px 9),
    fontWeight 400,
    color (hexColor "9eaa98"),
    letterSpacing (px 0)
  ],
  rule (.compound [(c "stat-detail"), (c "green")]) [
    color (hexColor "739e78")
  ],
  rule (c "section-heading") [
    display .flex,
    alignItems .center,
    justifyContent .spaceBetween,
    gap (px 15),
    margin (sides (px 32) (px 0) (px 15))
  ],
  rule (.descendant (c "section-heading") (.type "h2")) [
    margin (all (px 0)),
    fontSize (px 15),
    fontWeight 580,
    letterSpacing (px (-0.2)),
    color (hexColor "4b5b49")
  ],
  rule (.descendant (c "section-heading") (.type "p")) [
    color (hexColor "939d90"),
    fontSize (px 10),
    margin (sides (px 6) (px 0) (px 0))
  ],
  rule (c "text-button") [
    color (hexColor "6c8f74"),
    border (stroke (px 0) .none currentColor),
    background .none,
    display .inlineFlex,
    alignItems .center,
    gap (px 6),
    fontSize (px 10),
    padding (axes (px 6) (px 0))
  ],
  rule (.compound [(c "text-button"), (.pseudo "hover")]) [
    color (hexColor "33644b")
  ]
]

private def taskStyles : Stylesheet := [
  rule (c "task-panel") [
    border (stroke (px 1) .solid lineColor),
    borderRadius (px 8),
    background (hexColor "fff"),
    overflow .hidden
  ],
  rule (c "task-toolbar") [
    display .flex,
    alignItems .center,
    gap (px 12),
    padding (axes (px 16) (px 18)),
    minHeight (px 68),
    borderBottom (stroke (px 1) .solid lineColor)
  ],
  rule (c "layout-switch") [
    display .flex,
    gap (px 3),
    background (hexColor "f1f4ee"),
    borderRadius (px 5),
    padding (all (px 3))
  ],
  rule (.descendant (c "layout-switch") (.type "button")) [
    display .flex,
    gap (px 6),
    alignItems .center,
    border (stroke (px 0) .none currentColor),
    color (hexColor "929d8d"),
    background transparent,
    borderRadius (px 4),
    padding (axes (px 5) (px 9)),
    fontSize (px 10)
  ],
  rule (.descendant (c "layout-switch") (.compound [(.type "button"), (c "active")])) [
    color (hexColor "557448"),
    background (hexColor "fff"),
    boxShadow #[shadow (px 0) (px 1) (px 3) (px 0) (hexColor "30402a0d")]
  ],
  rule (c "toolbar-divider") [
    height (px 18),
    width (px 1),
    background (hexColor "e6ebe1"),
    margin (axes (px 0) (px 2))
  ],
  rule (c "filter-control") [
    position .relative,
    display .flex,
    alignItems .center,
    color (hexColor "9aa591")
  ],
  rule (.descendant (c "filter-control") (.type "select")) [
    border (stroke (px 1) .solid (hexColor "e6eadf")),
    background (hexColor "fff"),
    borderRadius (px 5),
    padding (edges (px 7) (px 25) (px 7) (px 10)),
    color (hexColor "8b9981"),
    fontSize (px 10),
    appearance .none,
    cursor .pointer,
    maxWidth (px 135)
  ],
  rule (.descendant (c "filter-control") (c "select-chevron")) [
    position .absolute,
    pointerEvents .none,
    right (px 8)
  ],
  rule (c "toolbar-spacer") [
    flex 1
  ],
  rule (c "result-count") [
    fontSize (px 10),
    color (hexColor "a0ab96"),
    whiteSpace .nowrap
  ],
  rule (c "table-scroll") [
    overflow .auto,
    position .relative
  ],
  rule (c "task-table") [
    width (percent 100),
    borderCollapse .collapse,
    textAlign .left,
    tableLayout .fixed
  ],
  rule (.descendant (c "task-table") (.type "th")) [
    height (px 38),
    background (hexColor "fafbf8"),
    borderBottom (stroke (px 1) .solid lineColor),
    color (hexColor "9ba694"),
    fontSize (px 9),
    fontWeight 500,
    padding (axes (px 0) (px 10))
  ],
  rule (.descendant (c "task-table") (.compound [(.type "th"), (.pseudo "first-child")])) [
    paddingLeft (px 22)
  ],
  rule (.descendant (c "task-table") (.type "td")) [
    padding (axes (px 15) (px 10)),
    borderBottom (stroke (px 1) .solid (hexColor "edf0e8")),
    fontSize (px 11),
    color (hexColor "94a086"),
    height (px 66)
  ],
  rule (.descendant (.descendant (c "task-table") (.compound [(.type "tr"), (.pseudo "last-child")])) (.type "td")) [
    borderBottom (stroke (px 0) .none currentColor)
  ],
  rule (.descendant (.descendant (c "task-table") (.type "tbody")) (.compound [(.type "tr"), (.pseudo "hover")])) [
    background (hexColor "fcfdf9")
  ],
  rule (.descendant (c "task-table") (c "task-name-cell")) [
    paddingLeft (px 22)
  ],
  rule (c "task-name-content") [
    display .flex,
    alignItems .center,
    gap (px 12),
    minWidth (px 0)
  ],
  rule (c "task-status-button") [
    border (stroke (px 1.5) .solid (hexColor "d5ddd0")),
    width (px 16),
    height (px 16),
    borderRadius (percent 50),
    background (hexColor "fff"),
    display .flex,
    alignItems .center,
    justifyContent .center,
    flexShrink 0,
    padding (all (px 0)),
    color (hexColor "fff")
  ],
  rule (.compound [(c "task-status-button"), (.pseudo "hover")]) [
    borderColor (hexColor "67a085")
  ],
  rule (.compound [(c "task-status-button"), (c "completed")]) [
    background (hexColor "86a987"),
    borderColor (hexColor "86a987")
  ],
  rule (.compound [(c "task-status-button"), (c "in-progress")]) [
    borderColor (hexColor "b6a3c8"),
    boxShadow #[shadow (px 0) (px 0) (px 0) (px 3) white (inset := true)],
    background (hexColor "bdaccb")
  ],
  rule (.compound [(c "task-status-button"), (c "in-review")]) [
    borderColor (hexColor "d3bd8f"),
    boxShadow #[shadow (px 0) (px 0) (px 0) (px 3) white (inset := true)],
    background (hexColor "d2bc8c")
  ],
  rule (c "task-title-button") [
    display .block,
    minWidth (px 0),
    border (stroke (px 0) .none currentColor),
    background .none,
    padding (all (px 0)),
    textAlign .left,
    color (hexColor "53634b"),
    fontSize (px 11),
    lineHeight 1.5,
    fontWeight 480,
    textOverflow .ellipsis,
    whiteSpace .nowrap,
    overflow .hidden
  ],
  rule (.compound [(c "task-title-button"), (.pseudo "hover")]) [
    color (hexColor "287660")
  ],
  rule (.compound [(c "task-title-button"), (c "completed")]) [
    color (hexColor "a2ac98"),
    textDecoration .lineThrough
  ],
  rule (c "task-subtitle") [
    color (hexColor "b3bba7"),
    fontSize (px 9),
    marginTop (px 4)
  ],
  rule (c "status-label") [
    whiteSpace .nowrap,
    display .inlineFlex,
    alignItems .center,
    gap (px 6),
    fontSize (px 9),
    padding (axes (px 4) (px 7)),
    borderRadius (px 4),
    background (hexColor "f1f3ed"),
    color (hexColor "9ba48e")
  ],
  rule (.compound [(c "status-label"), (c "in-progress")]) [
    background (hexColor "efebf4"),
    color (hexColor "a090b1")
  ],
  rule (.compound [(c "status-label"), (c "in-review")]) [
    background (hexColor "f6f0e3"),
    color (hexColor "b5a070")
  ],
  rule (.compound [(c "status-label"), (c "completed")]) [
    background (hexColor "eaf1e6"),
    color (hexColor "91aa80")
  ],
  rule (c "priority-label") [
    display .inlineFlex,
    alignItems .center,
    gap (px 6),
    fontSize (px 9),
    color (hexColor "9daa91")
  ],
  rule (c "priority-bars") [
    width (px 13),
    height (px 12),
    display .inlineFlex,
    alignItems .flexEnd,
    gap (px 2),
    color (hexColor "8fa984")
  ],
  rule (.descendant (c "priority-bars") (.type "i")) [
    display .block,
    width (px 3),
    height (px 4),
    background currentColor,
    borderRadius (px 1)
  ],
  rule (.descendant (c "priority-bars") (.compound [(.type "i"), (.nthChild 0 2)])) [
    height (px 7),
    opacity 0.25
  ],
  rule (.descendant (c "priority-bars") (.compound [(.type "i"), (.nthChild 0 3)])) [
    height (px 10),
    opacity 0.25
  ],
  rule (.descendant (.compound [(c "priority-label"), (c "medium")]) (c "priority-bars")) [
    color (hexColor "c7b583")
  ],
  rule (.descendant (.descendant (.compound [(c "priority-label"), (c "medium")]) (c "priority-bars")) (.compound [(.type "i"), (.nthChild 0 2)])) [
    opacity 1
  ],
  rule (.descendant (.compound [(c "priority-label"), (c "high")]) (c "priority-bars")) [
    color (hexColor "c9a08d")
  ],
  rule (.descendant (.descendant (.compound [(c "priority-label"), (c "high")]) (c "priority-bars")) (.type "i")) [
    opacity 1
  ],
  rule (c "assignee-cell") [
    display .inlineFlex,
    alignItems .center,
    gap (px 7),
    whiteSpace .nowrap,
    fontSize (px 9)
  ],
  rule (.descendant (c "assignee-cell") (c "avatar")) [
    width (px 24),
    height (px 24),
    fontSize (px 8)
  ],
  rule (c "date-label") [
    fontSize (px 10),
    whiteSpace .nowrap
  ],
  rule (.compound [(c "date-label"), (c "overdue")]) [
    color (hexColor "c69887")
  ],
  rule (c "task-footer") [
    display .flex,
    justifyContent .spaceBetween,
    alignItems .center,
    borderTop (stroke (px 1) .solid lineColor),
    padding (axes (px 10) (px 22)),
    minHeight (px 43),
    color (hexColor "a4af99"),
    fontSize (px 9)
  ],
  rule (.descendant (c "task-footer") (c "text-button")) [
    color (hexColor "8b9d7c")
  ],
  rule (c "board") [
    display .grid,
    gridTemplateColumns (repeatTracks 4 #[fr 1]),
    gap (px 14),
    padding (all (px 19)),
    alignItems .start
  ],
  rule (c "board-column") [
    background (hexColor "f7f9f3"),
    borderRadius (px 6),
    minHeight (px 160),
    padding (all (px 11))
  ],
  rule (c "board-heading") [
    display .flex,
    alignItems .center,
    gap (px 8),
    marginBottom (px 13),
    fontSize (px 10),
    color (hexColor "879579")
  ],
  rule (.descendant (c "board-heading") (c "board-count")) [
    marginLeft .auto,
    color (hexColor "a3ae97"),
    background (hexColor "edf1e7"),
    borderRadius (px 4),
    padding (axes (px 2) (px 5)),
    fontSize (px 9)
  ],
  rule (c "board-card") [
    padding (all (px 12)),
    border (stroke (px 1) .solid (hexColor "e7ecdf")),
    borderRadius (px 6),
    background white,
    marginBottom (px 9)
  ],
  rule (.descendant (c "board-card") (c "task-title-button")) [
    whiteSpace .normal,
    fontSize (px 11),
    lineHeight 1.6,
    width (percent 100)
  ],
  rule (c "board-card-bottom") [
    display .flex,
    alignItems .center,
    justifyContent .spaceBetween,
    marginTop (px 15)
  ],
  rule (c "board-card-actions") [
    display .flex,
    justifyContent .spaceBetween,
    alignItems .center,
    marginTop (px 10),
    fontSize (px 9),
    color (hexColor "a2ad95")
  ],
  rule (.descendant (c "board-card-actions") (c "task-status-button")) [
    width (px 15),
    height (px 15)
  ]
]

private def projectStyles : Stylesheet := [
  rule (c "project-grid") [
    display .grid,
    gridTemplateColumns (repeatTracks 3 #[fr 1]),
    gap (px 17)
  ],
  rule (c "project-card") [
    display .block,
    width (percent 100),
    textAlign .left,
    border (stroke (px 1) .solid lineColor),
    borderRadius (px 8),
    background (hexColor "fff"),
    padding (all (px 20)),
    cssWide color .inherit
  ],
  rule (.compound [(c "project-card"), (.pseudo "hover")]) [
    borderColor (hexColor "cad8c4"),
    boxShadow #[shadow (px 0) (px 4) (px 15) (px 0) (hexColor "394b2a05")]
  ],
  rule (c "project-card-top") [
    display .flex,
    alignItems .center,
    justifyContent .spaceBetween,
    marginBottom (px 18)
  ],
  rule (c "project-card-icon") [
    width (px 34),
    height (px 34),
    display .grid,
    placeItems .center,
    borderRadius (px 8),
    background (hexColor "eeebf4"),
    color (hexColor "a28eae")
  ],
  rule (.compound [(c "project-card-icon"), (c "mint")]) [
    background (hexColor "e9f0e4"),
    color (hexColor "8fa878")
  ],
  rule (.compound [(c "project-card-icon"), (c "blue")]) [
    background (hexColor "e9eff1"),
    color (hexColor "8aa2b2")
  ],
  rule (.compound [(c "project-card-icon"), (c "peach")]) [
    background (hexColor "f6ece2"),
    color (hexColor "b9a17e")
  ],
  rule (.descendant (c "project-card") (.type "h3")) [
    margin (sides (px 0) (px 0) (px 7)),
    fontSize (px 13),
    fontWeight 550,
    color (hexColor "5b6a50")
  ],
  rule (.descendant (c "project-card") (.type "p")) [
    color (hexColor "a2ad96"),
    fontSize (px 10),
    lineHeight 1.7,
    margin (sides (px 0) (px 0) (px 19)),
    minHeight (px 34)
  ],
  rule (c "project-progress-meta") [
    display .flex,
    justifyContent .spaceBetween,
    color (hexColor "a8b09b"),
    fontSize (px 9),
    marginBottom (px 7)
  ],
  rule (c "progress-track") [
    height (px 4),
    borderRadius (px 4),
    background (hexColor "eef2e8"),
    overflow .hidden
  ],
  rule (c "progress-fill") [
    display .block,
    height (percent 100),
    background (hexColor "a2b48f"),
    borderRadius (px 4)
  ],
  rule (c "project-card-footer") [
    display .flex,
    alignItems .center,
    justifyContent .spaceBetween,
    borderTop (stroke (px 1) .solid (hexColor "edf0e7")),
    marginTop (px 19),
    paddingTop (px 14)
  ],
  rule (.descendant (c "project-card-footer") (c "avatar")) [
    width (px 24),
    height (px 24),
    fontSize (px 7),
    borderColor white
  ],
  rule (.descendant (c "project-card-footer") (c "date-label")) [
    color (hexColor "a8b29c"),
    fontSize (px 9),
    display .flex,
    gap (px 5),
    alignItems .center
  ]
]

private def activityStyles : Stylesheet := [
  rule (c "overview-columns") [
    display .grid,
    gridTemplateColumns (tracks #[fr 1.5, fr 1]),
    gap (px 23)
  ],
  rule (c "activity-panel") [
    border (stroke (px 1) .solid lineColor),
    borderRadius (px 8),
    background white,
    padding (axes (px 7) (px 23))
  ],
  rule (c "activity-item") [
    display .flex,
    gap (px 12),
    padding (axes (px 19) (px 0)),
    position .relative
  ],
  rule (.adjacent (c "activity-item") (c "activity-item")) [
    borderTop (stroke (px 1) .solid (hexColor "eff2e8"))
  ],
  rule (c "activity-copy") [
    color (hexColor "8e9d7f"),
    fontSize (px 11),
    lineHeight 1.7
  ],
  rule (.descendant (c "activity-copy") (.type "strong")) [
    color (hexColor "667955"),
    fontWeight 550
  ],
  rule (c "activity-time") [
    fontSize (px 9),
    color (hexColor "acb79e"),
    marginTop (px 4)
  ],
  rule (c "empty-state") [
    padding (axes (px 55) (px 20)),
    textAlign .center,
    color (hexColor "a0ad90")
  ],
  rule (.child (c "empty-state") (c "icon")) [
    margin (sides (px 0) .auto (px 14)),
    color (hexColor "aabc97")
  ],
  rule (.descendant (c "empty-state") (.type "h3")) [
    fontWeight 550,
    fontSize (px 14),
    color (hexColor "7a9168"),
    margin (sides (px 0) (px 0) (px 8))
  ],
  rule (.descendant (c "empty-state") (.type "p")) [
    fontSize (px 11),
    margin (sides (px 0) (px 0) (px 18)),
    lineHeight 1.7
  ],
  rule (c "error-banner") [
    display .flex,
    alignItems .center,
    gap (px 11),
    padding (axes (px 12) (px 16)),
    border (stroke (px 1) .solid (hexColor "eacfc2")),
    borderRadius (px 7),
    marginBottom (px 20),
    background (hexColor "fff6ef"),
    color (hexColor "af8170"),
    fontSize (px 11)
  ],
  rule (.descendant (c "error-banner") (c "btn")) [
    marginLeft .auto
  ],
  rule (c "loading-state") [
    padding (axes (px 65) (px 20)),
    textAlign .center,
    color (hexColor "9bab88"),
    fontSize (px 12)
  ],
  rule (c "spinner") [
    width (px 23),
    height (px 23),
    display .block,
    border (stroke (px 2) .solid (hexColor "e4eadc")),
    borderTopColor (hexColor "82aa87"),
    borderRadius (percent 50),
    animation #[{name := .named "spin", duration := seconds 0.8, timing := .linear, iterationCount := .infinite}],
    margin (sides (px 0) .auto (px 16))
  ],
  .keyframes (.named "spin") [
    { positions := [100], declarations := [
      transform #[.rotate (deg 360)]
    ] }
  ]
]

private def editorStyles : Stylesheet := [
  rule (c "drawer-overlay") [
    position .fixed,
    inset (all (px 0)),
    background (hexColor "14261e55"),
    backdropFilter #[.blur (px 2)],
    zIndex 40,
    display .flex,
    justifyContent .flexEnd
  ],
  rule (c "drawer") [
    background (hexColor "fff"),
    width (px 500),
    maxWidth (percent 100),
    height (percent 100),
    overflowY .auto,
    display .flex,
    flexDirection .column,
    boxShadow #[shadow (px (-12)) (px 0) (px 50) (px 0) (hexColor "1b332a16")]
  ],
  rule (c "drawer-header") [
    display .flex,
    justifyContent .spaceBetween,
    alignItems .center,
    padding (sides (px 27) (px 29) (px 22)),
    borderBottom (stroke (px 1) .solid lineColor)
  ],
  rule (.descendant (c "drawer-header") (.type "h2")) [
    margin (all (px 0)),
    fontSize (px 18),
    color (hexColor "455a3c"),
    fontWeight 580,
    letterSpacing (px (-0.4))
  ],
  rule (.descendant (c "drawer-header") (.type "p")) [
    margin (sides (px 7) (px 0) (px 0)),
    fontSize (px 10),
    color (hexColor "9ba98c")
  ],
  rule (c "drawer-form") [
    display .flex,
    flexDirection .column,
    flex 1
  ],
  rule (c "drawer-fields") [
    padding (axes (px 27) (px 29)),
    flex 1
  ],
  rule (c "field") [
    marginBottom (px 23)
  ],
  rule (.descendant (c "field") (.type "label")) [
    display .block,
    fontSize (px 11),
    color (hexColor "7c8e6b"),
    fontWeight 500,
    marginBottom (px 9)
  ],
  .style [(.descendant (c "field") (.type "input")), (.descendant (c "field") (.type "textarea")), (.descendant (c "field") (.type "select"))] [
    width (percent 100),
    border (stroke (px 1) .solid (hexColor "dfe7d6")),
    borderRadius (px 6),
    background (hexColor "fff"),
    padding (axes (px 11) (px 12)),
    fontSize (px 12),
    color (hexColor "536d41"),
    lineHeight 1.6
  ],
  .style [(.descendant (c "field") (.compound [(.type "input"), (.pseudo "focus")])), (.descendant (c "field") (.compound [(.type "textarea"), (.pseudo "focus")])), (.descendant (c "field") (.compound [(.type "select"), (.pseudo "focus")]))] [
    borderColor (hexColor "91b59a"),
    boxShadow #[shadow (px 0) (px 0) (px 0) (px 3) (hexColor "8eb8a013")]
  ],
  .style [(.descendant (c "field") (.compound [(.type "input"), (.pseudoElement "placeholder")])), (.descendant (c "field") (.compound [(.type "textarea"), (.pseudoElement "placeholder")]))] [
    color (hexColor "b1bda3")
  ],
  rule (.descendant (c "field") (.type "textarea")) [
    resize .vertical,
    minHeight (px 125)
  ],
  rule (.descendant (c "field") (.type "select")) [
    appearance .auto
  ],
  rule (c "field-hint") [
    fontSize (px 9),
    color (hexColor "a5b496"),
    marginTop (px 7),
    lineHeight 1.6
  ],
  rule (c "field-row") [
    display .grid,
    gridTemplateColumns (tracks #[fr 1, fr 1]),
    gap (px 19)
  ],
  rule (c "form-error") [
    background (hexColor "fff4ef"),
    border (stroke (px 1) .solid (hexColor "ebd5c6")),
    borderRadius (px 6),
    padding (all (px 12)),
    marginBottom (px 20),
    color (hexColor "b1856b"),
    fontSize (px 11)
  ],
  rule (c "drawer-footer") [
    display .flex,
    justifyContent .flexEnd,
    alignItems .center,
    gap (px 10),
    padding (axes (px 20) (px 29)),
    borderTop (stroke (px 1) .solid lineColor),
    background (hexColor "fbfcf8")
  ],
  rule (.descendant (c "drawer-footer") (c "btn-danger")) [
    marginRight .auto
  ],
  rule (c "delete-confirm") [
    background (hexColor "fff7f0"),
    color (hexColor "a18166"),
    padding (axes (px 16) (px 29)),
    display .flex,
    gap (px 12),
    alignItems .center,
    fontSize (px 11),
    borderTop (stroke (px 1) .solid (hexColor "f0dfce"))
  ],
  rule (.descendant (c "delete-confirm") (.type "p")) [
    margin (all (px 0)),
    flex 1,
    lineHeight 1.6
  ],
  rule (c "toast") [
    position .fixed,
    bottom (px 24),
    left ((percent 50) + ((px 118) : LengthPercentage)),
    transform #[.translateX (percent (-50))],
    zIndex 60,
    display .flex,
    alignItems .center,
    gap (px 10),
    border (stroke (px 1) .solid (hexColor "cfdcca")),
    background white,
    color (hexColor "6a8656"),
    borderRadius (px 8),
    boxShadow #[shadow (px 0) (px 8) (px 35) (px 0) (hexColor "37472914")],
    fontSize (px 11),
    padding (axes (px 12) (px 15)),
    maxWidth ((vw 100) - (px 36))
  ],
  rule (.descendant (c "toast") (c "icon-button")) [
    width (px 24),
    height (px 24)
  ],
  rule (c "mobile-backdrop") [
    display .none
  ]
]

private def responsiveStyles : Stylesheet := [
  .media (.minWidth (px 1550)) [
    rule (c "content") [
      paddingTop (px 43)
    ],
    rule (.descendant (c "task-table") (.type "td")) [
      height (px 73)
    ],
    rule (c "stat-card") [
      padding (axes (px 21) (px 23))
    ]
  ],
  .media (.maxWidth (px 1200)) [
    rule (c "sidebar") [
      width (px 215),
      paddingLeft (px 12),
      paddingRight (px 12)
    ],
    rule (c "workspace-main") [
      marginLeft (px 215)
    ],
    rule (c "topbar") [
      padding (axes (px 0) (px 28)),
      gap (px 14)
    ],
    rule (c "content") [
      padding (axes (px 30) (px 28))
    ],
    rule (c "search-box") [
      width (px 180)
    ],
    rule (c "shortcut") [
      display .none
    ],
    rule (c "stats-grid") [
      gap (px 11)
    ],
    rule (c "stat-card") [
      padding (all (px 15))
    ],
    rule (c "stat-detail") [
      fontSize (px 8)
    ],
    rule (c "board") [
      gap (px 9),
      padding (all (px 12))
    ],
    rule (c "board-column") [
      padding (all (px 8))
    ],
    rule (c "board-card") [
      padding (all (px 10))
    ],
    rule (c "assignee-name") [
      display .none
    ],
    .style [(.descendant (c "task-table") (.type "td")), (.descendant (c "task-table") (.type "th"))] [
      paddingLeft (px 8),
      paddingRight (px 8)
    ],
    .style [(.descendant (c "task-table") (c "task-name-cell")), (.descendant (c "task-table") (.compound [(.type "th"), (.pseudo "first-child")]))] [
      paddingLeft (px 17)
    ],
    rule (c "toast") [
      left ((percent 50) + ((px 107) : LengthPercentage))
    ]
  ],
  .media (.maxWidth (px 1000)) [
    rule (c "sidebar") [
      width (px 192)
    ],
    rule (c "workspace-main") [
      marginLeft (px 192)
    ],
    rule (c "brand") [
      fontSize (px 24)
    ],
    rule (c "nav-item") [
      fontSize (px 11),
      padding (axes (px 11) (px 13))
    ],
    rule (c "workspace-label") [
      fontSize (px 10)
    ],
    rule (c "sidebar-note") [
      display .none
    ],
    rule (c "topbar") [
      padding (axes (px 0) (px 22))
    ],
    rule (c "content") [
      padding (axes (px 28) (px 22))
    ],
    rule (c "search-box") [
      width (px 155)
    ],
    rule (c "breadcrumb") [
      fontSize (px 10)
    ],
    rule (c "heading-actions") [
      gap (px 6)
    ],
    rule (c "member-count") [
      display .none
    ],
    rule (c "stats-grid") [
      gridTemplateColumns (repeatTracks 2 #[fr 1]),
      gap (px 12)
    ],
    rule (c "stat-card") [
      padding (axes (px 15) (px 18))
    ],
    rule (c "stat-value") [
      marginTop (px 6)
    ],
    rule (c "task-toolbar") [
      gap (px 8),
      padding (all (px 14)),
      flexWrap .wrap
    ],
    rule (c "toolbar-divider") [
      display .none
    ],
    rule (c "result-count") [
      display .none
    ],
    rule (.descendant (c "filter-control") (.type "select")) [
      maxWidth (px 110),
      fontSize (px 9)
    ],
    rule (c "task-table") [
      minWidth (px 610)
    ],
    rule (c "project-grid") [
      gap (px 12)
    ],
    rule (c "project-card") [
      padding (all (px 15))
    ],
    rule (.descendant (c "project-card") (.type "h3")) [
      fontSize (px 11)
    ],
    rule (.descendant (c "project-card") (.type "p")) [
      fontSize (px 9)
    ],
    rule (c "project-card-footer") [
      flexWrap .wrap,
      gap (px 11)
    ],
    rule (c "board") [
      gridTemplateColumns (repeatTracks 2 #[fr 1])
    ],
    rule (c "overview-columns") [
      gridTemplateColumns (tracks #[fr 1]),
      gap (px 0)
    ],
    rule (c "toast") [
      left ((percent 50) + ((px 96) : LengthPercentage))
    ]
  ],
  .media (.maxWidth (px 760)) [
    rule (c "sidebar") [
      transform #[.translateX (percent (-100))],
      width (px 236),
      transition #[{property := "transform", duration := seconds 0.2, timing := .ease}],
      zIndex 31
    ],
    rule (.compound [(c "sidebar"), (c "open")]) [
      transform #[.translateX (px 0)]
    ],
    rule (.adjacent (.compound [(c "sidebar"), (c "open")]) (c "mobile-backdrop")) [
      display .block,
      position .fixed,
      inset (all (px 0)),
      background (hexColor "18362466"),
      zIndex 30,
      border (stroke (px 0) .none currentColor)
    ],
    rule (.descendant (c "sidebar") (c "nav-item")) [
      fontSize (px 12),
      padding (axes (px 12) (px 15))
    ],
    rule (c "workspace-label") [
      fontSize (px 12)
    ],
    rule (c "sidebar-note") [
      display .block
    ],
    rule (c "workspace-main") [
      marginLeft (px 0)
    ],
    rule (c "mobile-menu") [
      display .inlineFlex,
      marginLeft (px (-4))
    ],
    rule (c "topbar") [
      height (px 68),
      padding (axes (px 0) (px 19)),
      gap (px 11)
    ],
    rule (c "breadcrumb") [
      display .none
    ],
    rule (c "header-spacer") [
      display .none
    ],
    rule (c "search-box") [
      flex 1,
      width .auto
    ],
    rule (.descendant (c "search-box") (.type "input")) [
      fontSize (px 12)
    ],
    rule (c "content") [
      padding (axes (px 28) (px 19))
    ],
    rule (.type "h1") [
      fontSize (px 25)
    ],
    rule (c "page-heading") [
      marginBottom (px 24)
    ],
    rule (c "page-description") [
      fontSize (px 11),
      maxWidth (px 310)
    ],
    rule (c "heading-actions") [
      display .none
    ],
    rule (c "project-meta") [
      gap (px 8)
    ],
    rule (c "meta-label") [
      fontSize (px 9)
    ],
    rule (c "pill") [
      fontSize (px 9)
    ],
    rule (c "stats-grid") [
      gap (px 10),
      marginBottom (px 23)
    ],
    rule (c "stat-card") [
      padding (axes (px 14) (px 15))
    ],
    rule (c "stat-top") [
      fontSize (px 10)
    ],
    rule (c "stat-value") [
      fontSize (px 25)
    ],
    rule (c "stat-detail") [
      fontSize (px 8)
    ],
    rule (c "task-toolbar") [
      padding (all (px 12)),
      gap (px 8)
    ],
    rule (c "layout-switch") [
      marginRight (px 2)
    ],
    rule (.descendant (c "layout-switch") (.type "button")) [
      padding (axes (px 5) (px 7))
    ],
    rule (.descendant (c "filter-control") (.type "select")) [
      maxWidth (px 104)
    ],
    rule (c "toolbar-spacer") [
      display .none
    ],
    rule (c "task-table") [
      minWidth (px 570)
    ],
    rule (.descendant (c "task-table") (.type "td")) [
      height (px 63)
    ],
    .style [(.descendant (c "task-table") (c "task-name-cell")), (.descendant (c "task-table") (.compound [(.type "th"), (.pseudo "first-child")]))] [
      paddingLeft (px 15)
    ],
    rule (c "task-footer") [
      padding (axes (px 10) (px 15))
    ],
    rule (.child (c "task-footer") (.type "span")) [
      maxWidth (px 150),
      fontSize (px 8)
    ],
    rule (c "project-grid") [
      gridTemplateColumns (tracks #[fr 1])
    ],
    rule (c "project-card") [
      padding (all (px 20))
    ],
    rule (.descendant (c "project-card") (.type "h3")) [
      fontSize (px 13)
    ],
    rule (.descendant (c "project-card") (.type "p")) [
      fontSize (px 11),
      minHeight (px 0)
    ],
    rule (c "project-card-footer") [
      flexWrap .nowrap
    ],
    rule (c "section-heading") [
      marginTop (px 26)
    ],
    rule (.descendant (c "section-heading") (.type "h2")) [
      fontSize (px 14)
    ],
    rule (c "board") [
      gridTemplateColumns (tracks #[fr 1, fr 1]),
      gap (px 10),
      padding (all (px 12))
    ],
    rule (c "board-column") [
      padding (all (px 9))
    ],
    rule (c "board-card") [
      padding (all (px 11))
    ],
    rule (c "drawer") [
      width (percent 100),
      maxWidth (px 500)
    ],
    rule (c "drawer-header") [
      padding (all (px 22))
    ],
    rule (c "drawer-fields") [
      padding (axes (px 24) (px 22))
    ],
    rule (c "drawer-footer") [
      padding (axes (px 18) (px 22))
    ],
    rule (c "field-row") [
      gap (px 14)
    ],
    rule (c "toast") [
      left (percent 50),
      bottom (px 18),
      fontSize (px 10)
    ],
    rule (c "error-banner") [
      flexWrap .wrap
    ]
  ],
  .media (.reducedMotion) [
    .style [.universal, (.compound [.universal, (.pseudoElement "before")]), (.compound [.universal, (.pseudoElement "after")])] [
      important (animationDuration (milliseconds 0.01)),
      important (transitionDuration (milliseconds 0.01))
    ]
  ]
]

private def confirmationStyles : Stylesheet := [
  rule (c "confirm-overlay") [
    position .fixed,
    inset (all (px 0)),
    zIndex 50,
    display .grid,
    placeItems .center,
    padding (all (px 22)),
    background (hexColor "15271d77"),
    backdropFilter #[.blur (px 2)]
  ],
  rule (c "confirm-dialog") [
    maxWidth (px 410),
    width (percent 100),
    borderRadius (px 11),
    background (hexColor "fff"),
    padding (all (px 28)),
    boxShadow #[shadow (px 0) (px 15) (px 70) (px 0) (hexColor "162b2330")]
  ],
  rule (.child (c "confirm-dialog") (c "icon")) [
    color (hexColor "bd937e"),
    marginBottom (px 18)
  ],
  rule (.descendant (c "confirm-dialog") (.type "h2")) [
    fontSize (px 20),
    fontWeight 570,
    letterSpacing (px (-0.4)),
    color (hexColor "4d6143"),
    margin (sides (px 0) (px 0) (px 12))
  ],
  rule (.descendant (c "confirm-dialog") (.type "p")) [
    fontSize (px 12),
    lineHeight 1.8,
    color (hexColor "94a084"),
    margin (sides (px 0) (px 0) (px 24))
  ],
  rule (c "confirm-actions") [
    display .flex,
    justifyContent .flexEnd,
    gap (px 10)
  ]
]

private def detailStyles : Stylesheet := [
  rule (c "page-description") [
    color (hexColor "71806e")
  ],
  rule (c "task-title-button") [
    fontSize (px 12),
    color (hexColor "42573c")
  ],
  rule (c "task-subtitle") [
    color (hexColor "7e8f71")
  ],
  .style [(c "stat-top"), (.descendant (c "task-table") (.type "th")), (c "result-count"), (c "project-progress-meta"), (c "task-footer")] [
    color (hexColor "748367")
  ],
  .style [(.descendant (c "task-table") (.type "td")), (c "date-label"), (c "assignee-cell"), (c "priority-label")] [
    color (hexColor "6f805f")
  ],
  rule (c "status-label") [
    color (hexColor "728261")
  ],
  rule (.compound [(c "status-label"), (c "in-progress")]) [
    color (hexColor "8b76a0")
  ],
  rule (.compound [(c "status-label"), (c "in-review")]) [
    color (hexColor "9c8346")
  ],
  rule (.compound [(c "status-label"), (c "completed")]) [
    color (hexColor "688952")
  ],
  rule (c "priority-label") [
    fontSize (px 10)
  ],
  rule (c "assignee-cell") [
    fontSize (px 10)
  ],
  rule (c "status-label") [
    fontSize (px 10)
  ],
  .style [(.descendant (c "project-card") (.type "p")), (.descendant (c "project-card-footer") (c "date-label")), (.descendant (c "section-heading") (.type "p")), (c "activity-time")] [
    color (hexColor "788c67")
  ],
  rule (.descendant (c "project-card") (.type "h3")) [
    color (hexColor "485e3b")
  ],
  rule (c "activity-copy") [
    color (hexColor "6f845c")
  ],
  rule (.descendant (c "field") (.type "label")) [
    color (hexColor "5b7448")
  ],
  rule (c "field-hint") [
    color (hexColor "7b9168")
  ],
  rule (.descendant (c "search-box") (.compound [(.type "input"), (.pseudoElement "placeholder")])) [
    color (hexColor "7b8c6e")
  ],
  rule (.descendant (c "filter-control") (.type "select")) [
    color (hexColor "6e825c")
  ],
  rule (.descendant (c "confirm-dialog") (.type "p")) [
    color (hexColor "71885c")
  ],
  rule (c "col-task") [
    width (percent 39)
  ],
  rule (c "col-status") [
    width (percent 16)
  ],
  rule (c "col-priority") [
    width (percent 12)
  ],
  rule (c "col-assignee") [
    width (percent 15)
  ],
  rule (c "col-due") [
    width (percent 12)
  ],
  rule (c "col-actions") [
    width (percent 6)
  ],
  rule (.child (c "task-name-content") (.type "div")) [
    minWidth (px 0),
    flex 1
  ],
  rule (.compound [(.type "progress"), (c "progress-track")]) [
    width (percent 100),
    display .block,
    appearance .none,
    border (stroke (px 0) .none currentColor),
    color (hexColor "a2b48f"),
    background (hexColor "eef2e8")
  ],
  rule (.compound [(.type "progress"), (c "progress-track"), (.vendorPseudoElement "-webkit-progress-bar")]) [
    background (hexColor "eef2e8"),
    borderRadius (px 4)
  ],
  rule (.compound [(.type "progress"), (c "progress-track"), (.vendorPseudoElement "-webkit-progress-value")]) [
    background (hexColor "a2b48f"),
    borderRadius (px 4)
  ],
  rule (.compound [(.type "progress"), (c "progress-track"), (.vendorPseudoElement "-moz-progress-bar")]) [
    background (hexColor "a2b48f"),
    borderRadius (px 4)
  ]
]

private def accessibilityStyles : Stylesheet := [
  rule (.compound [(.type "body"), (c "dialog-open")]) [
    overflow .hidden
  ],
  rule (c "breadcrumb") [
    fontSize (px 12),
    color (hexColor "758171")
  ],
  .style [(c "page-description"), (.descendant (c "project-card") (.type "p"))] [
    color (hexColor "63755b")
  ],
  .style [(c "eyebrow"), (c "meta-label"), (c "member-count")] [
    color (hexColor "75846b")
  ],
  rule (c "stat-top") [
    color (hexColor "647659"),
    fontSize (px 11)
  ],
  .style [(c "stat-detail"), (.compound [(c "stat-detail"), (c "green")])] [
    color (hexColor "6d8060"),
    fontSize (px 10)
  ],
  rule (c "task-subtitle") [
    color (hexColor "687b5b"),
    fontSize (px 10)
  ],
  .style [(.descendant (c "task-table") (.type "th")), (c "result-count"), (c "task-footer")] [
    color (hexColor "667b58"),
    fontSize (px 10)
  ],
  .style [(c "project-progress-meta"), (.descendant (c "project-card-footer") (c "date-label")), (.descendant (c "section-heading") (.type "p")), (c "activity-time")] [
    color (hexColor "647b55"),
    fontSize (px 10)
  ],
  rule (.adjacent (.child (c "project-progress-meta") .universal) .universal) [
    marginLeft .auto
  ],
  .style [(.descendant (c "search-box") (.compound [(.type "input"), (.pseudoElement "placeholder")])), (.descendant (c "field") (.compound [(.type "input"), (.pseudoElement "placeholder")])), (.descendant (c "field") (.compound [(.type "textarea"), (.pseudoElement "placeholder")]))] [
    color (hexColor "748367")
  ],
  rule (.descendant (c "filter-control") (.type "select")) [
    color (hexColor "627954"),
    fontSize (px 11)
  ],
  rule (c "status-label") [
    color (hexColor "63764f")
  ],
  rule (.compound [(c "status-label"), (c "in-progress")]) [
    color (hexColor "7f6595")
  ],
  rule (.compound [(c "status-label"), (c "in-review")]) [
    color (hexColor "886f36")
  ],
  rule (.compound [(c "status-label"), (c "completed")]) [
    color (hexColor "587842")
  ],
  rule (.compound [(c "pill"), (c "neutral")]) [
    color (hexColor "748366")
  ],
  rule (.compound [(c "pill"), (c "green")]) [
    color (hexColor "4f7e56")
  ],
  rule (.compound [(c "pill"), (c "amber")]) [
    color (hexColor "88703e")
  ],
  .style [(.descendant (c "task-footer") (c "text-button")), (c "text-button")] [
    color (hexColor "587c49")
  ],
  .style [(.descendant (c "drawer-header") (.type "p")), (c "field-hint")] [
    color (hexColor "70845f")
  ],
  .media (.maxWidth (px 760)) [
    rule (c "stat-detail") [
      fontSize (px 9)
    ],
    rule (.descendant (c "filter-control") (.type "select")) [
      fontSize (px 10)
    ],
    rule (.descendant (c "task-table") (.type "th")) [
      fontSize (px 9)
    ]
  ]
]

def styles : Stylesheet :=
  foundationStyles ++
  navigationStyles ++
  headerStyles ++
  headingStyles ++
  summaryStyles ++
  taskStyles ++
  projectStyles ++
  activityStyles ++
  editorStyles ++
  responsiveStyles ++
  confirmationStyles ++
  detailStyles ++
  accessibilityStyles

end Web.Examples.Workspace
