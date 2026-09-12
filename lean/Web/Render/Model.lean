import Render.Serialize
import Render.Envelope
import Core.Transition

namespace Web.Render

def startup (component : Component effects Props State Msg Output View)
    (restore : Props → Snapshot → Except Error State) : Payload Props Snapshot → Except Error (ComponentState Props State)
  | .initialize props => .ok (component.initialState props)
  | .restore props snapshot => (restore props snapshot).map fun state => ⟨props, state⟩

def componentHtml (component : Component effects Props State Msg Output (Html Msg))
    (state : ComponentState Props State) (options : Options := {}) : Except Diagnostic String :=
  html (component.view state.props state.state) options

def initialHtml (component : Component effects Props State Msg Output (Html Msg))
    (props : Props) (options : Options := {}) : Except Diagnostic String :=
  componentHtml component (component.initialState props) options

end Web.Render
