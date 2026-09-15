import IR.Visual.Model

namespace Web.Integration.VisualFixture

def view (_ : Unit) : IR.View Bool := IR.Visual.stopButton.toView

open Css in
def styles : Css.Stylesheet := IR.Visual.stopButton.stylesheet ++ [
  rule (.type "body") [margin (px 0)],
  rule (.id (.named "below")) [position .fixed, inset (px 0), zIndex 0, backgroundColor white]]

end Web.Integration.VisualFixture
