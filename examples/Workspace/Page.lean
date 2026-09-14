import Render.Page

namespace Web.Examples.Workspace

def document : Web.Render.Document :=
  Web.Render.Document.application "Harbor · Team workspace" "app" [
    .themeColor "#182c2a"
  ]

end Web.Examples.Workspace
