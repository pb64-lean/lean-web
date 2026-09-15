import Server.Native.Server
import Server.Native.Site
import Std.Async.Signal

namespace Web.Server.Tool

open Std Async Native

private structure Options where
  host : String := "127.0.0.1"
  port : Nat := 8080
  site : SiteOptions := {}

private def usage := "Usage: preview DIST [PORT] [--host ADDRESS] [--max-assets N] [--max-total-bytes N] [--max-manifest-bytes N] [--max-response-bytes N]"

private def natural (name value : String) : Except String Nat := do
  unless !value.isEmpty && value.toList.all Char.isDigit do
    throw ("Invalid " ++ name)
  let some result := value.toNat? | throw ("Invalid " ++ name)
  return result

private def parse : List String → Options → Bool → Except String Options
  | [], options, _ => .ok options
  | "--host" :: value :: rest, options, portSet => parse rest { options with host := value } portSet
  | "--max-assets" :: value :: rest, options, portSet => do
    let value ← natural "asset limit" value
    parse rest { options with site.maxAssets := value } portSet
  | "--max-total-bytes" :: value :: rest, options, portSet => do
    let value ← natural "total byte limit" value
    parse rest { options with site.totalBytes := value } portSet
  | "--max-manifest-bytes" :: value :: rest, options, portSet => do
    let value ← natural "manifest byte limit" value
    parse rest { options with site.manifest.maxBytes := value } portSet
  | "--max-response-bytes" :: value :: rest, options, portSet => do
    let value ← natural "response byte limit" value
    parse rest { options with site.limits.responseBytes := value } portSet
  | value :: rest, options, false => do
    let port ← natural "port" value
    unless port ≤ 65535 do throw "Invalid port"
    parse rest { options with port } true
  | _, _, _ => .error usage

private def run (arguments : List String) : IO Unit := do
  let directory :: arguments := arguments | throw <| IO.userError usage
  let options ← match parse arguments {} false with
    | .ok options => pure options
    | .error error => throw <| IO.userError error
  let address : Net.SocketAddress ← match Net.IPv4Addr.ofString options.host with
    | some address => pure (.v4 ⟨address, options.port.toUInt16⟩)
    | none => match Net.IPv6Addr.ofString options.host with
      | some address => pure (.v6 ⟨address, options.port.toUInt16⟩)
      | none => throw <| IO.userError "Expected numeric IP address"
  let host := if options.host.contains ':' then "[" ++ options.host ++ "]" else options.host
  let site ← Site.load ⟨directory⟩ options.site
  let handler : Handler := fun _ _ request => do
    return .ok ((← site.respond request).getD (.full {
      status := 404
      headers := [("content-type", "text/plain; charset=utf-8")]
      body := "Not found\n".toUTF8
    }))
  let interrupt ← Signal.Waiter.mk .sigint false
  let terminate ← Signal.Waiter.mk .sigterm false
  let interruptTask ← interrupt.wait
  let terminateTask ← terminate.wait
  try
    let server ← (serve address handler {
      limits := options.site.limits
      security := ⟨"http://" ++ host ++ ":" ++ toString options.port, true⟩ }).block
    try
      let output ← IO.getStdout
      output.putStrLn ("http://" ++ host ++ ":" ++ toString server.address.port.toNat)
      output.flush
      (Selectable.one #[.case (taskSelector interruptTask) (fun _ => pure ()),
        .case (taskSelector terminateTask) (fun _ => pure ())]).block
    finally server.stopAndWait.block
  finally
    interrupt.stop
    terminate.stop

end Web.Server.Tool

def main (arguments : List String) : IO UInt32 := do
  try Web.Server.Tool.run arguments; pure 0
  catch error => IO.eprintln (toString error); pure 1
