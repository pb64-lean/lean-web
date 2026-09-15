import Codec.Types

namespace Web.Browser

def valueKind : Codec.Value → String
  | .null => "null"
  | .bool _ => "boolean"
  | .number _ => "number"
  | .string _ => "string"
  | .array _ => "array"
  | .object _ => "object"

def valueText : Codec.Value → String
  | .string value | .number value => value
  | _ => ""

def valueBoolean : Codec.Value → Bool
  | .bool value => value
  | _ => false

def valueItems : Codec.Value → Array Codec.Value
  | .array values => values.toArray
  | .object fields => (fields.map Prod.snd).toArray
  | _ => #[]

def valueKeys : Codec.Value → Array String
  | .object fields => (fields.map Prod.fst).toArray
  | _ => #[]

def valueNull : Codec.Value := .null
def valueBool (value : Bool) : Codec.Value := .bool value
def valueNumber (value : String) : Codec.Value := .number value
def valueString (value : String) : Codec.Value := .string value
def valueArray (values : Array Codec.Value) : Codec.Value := .array values.toList
def valueObject (keys : Array String) (values : Array Codec.Value) : Codec.Value :=
  .object (keys.toList.zip values.toList)

end Web.Browser
