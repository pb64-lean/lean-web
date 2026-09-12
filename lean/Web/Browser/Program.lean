import Core.Transition
import Html.Model

namespace Web.Browser

def programInit (program : Program effects Model Msg InitialData (Html Msg))
    (initialData : InitialData) : Model := program.init initialData

def programActivate (program : Program effects Model Msg InitialData (Html Msg))
    (state : Model) : Plan effects Msg := program.activate state

def programView (program : Program effects Model Msg InitialData (Html Msg))
    (state : Model) : Html Msg := program.view state

def programUpdate (program : Program effects Model Msg InitialData (Html Msg))
    (state : Model) (message : Msg) : Model × Plan effects Msg := program.update state message

def updateState (update : Model × Plan effects Msg) : Model := update.1

def updatePlan (update : Model × Plan effects Msg) : Plan effects Msg := update.2

def stepState (step : Step effects State Msg Output) : State := step.state

def stepPlan (step : Step effects State Msg Output) : Plan effects Msg := step.plan

def stepOutputs (step : Step effects State Msg Output) : Array Output := step.outputs.toArray

def componentStateProps (current : ComponentState Props State) : Props := current.props

def componentStateState (current : ComponentState Props State) : State := current.state

end Web.Browser
