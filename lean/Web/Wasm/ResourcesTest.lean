import Wasm.Resources

open Web

def main : IO Unit := do
  let token := "web-resource:0123456789abcdef0123456789abcdef"
  let .ok url := Wasm.Resources.ObjectUrl.codec.decode (Lean.toJson token).compress
    | throw (IO.userError "Resource URL codec rejected a token")
  unless url.token == token do throw (IO.userError "Resource URL codec changed a token")
  for invalid in ["blob:https://example.test/unknown", "data:text/plain,unsafe", "web-resource:missing"] do
    if (Wasm.Resources.ObjectUrl.codec.decode (Lean.toJson invalid).compress).isOk then
      throw (IO.userError "Resource URL codec accepted an invalid token")
  unless url.download "notes.txt" == [url.href, .text ⟨none, "download"⟩ (some "notes.txt")] do
    throw (IO.userError "Download attributes changed")
  let start := Wasm.Resources.acquire (Wasm.Resources.create "hello".toUTF8 "text/plain")
    (fun _ => true) (fun _ => false)
  unless start.resources == .component && (start.map not).resources == .component do
    throw (IO.userError "Resource task lost its component lifetime")
