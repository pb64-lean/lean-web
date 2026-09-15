import Workspace.Server.Native
import Std.Async.DNS
import Std.Async.Signal

open Web Web.Examples.Workspace.Server Std Async

private structure Options where
  host : String := "127.0.0.1"
  port : Nat := 8081
  site : String
  dataFile : String

private def usage := "Usage: server [--site DIST] [--host ADDRESS] [--port PORT] [--data FILE]"

private def parse : List String → Options → Except String Options
  | [], options => if options.site.isEmpty then .error usage else .ok options
  | "--host" :: value :: rest, options => parse rest { options with host := value }
  | "--site" :: value :: rest, options => parse rest { options with site := value }
  | "--data" :: value :: rest, options => parse rest { options with dataFile := value }
  | "--port" :: value :: rest, options => do
    let some port := value.toNat? | throw "Invalid server port"
    unless !value.isEmpty && value.toList.all Char.isDigit && port ≤ 65535 do throw "Invalid server port"
    parse rest { options with port }
  | _, _ => .error usage

private def run (arguments : List String) : IO Unit := do
  let home := (← IO.getEnv "HOME").getD "."
  let defaultSite := ((← IO.appDir) / ".." / "dist").toString
  let options ← match parse arguments {
      site := (← IO.getEnv "LEAN_WEB_SERVER_ARTIFACT").getD defaultSite,
      dataFile := ((System.FilePath.mk home) / ".local" / "share" / "lean-web" / "workspace.json").toString } with
    | .ok options => pure options
    | .error error => throw <| IO.userError error
  let address : Net.SocketAddress ← match Net.IPv4Addr.ofString options.host with
    | some address => pure (.v4 ⟨address, options.port.toUInt16⟩ : Net.SocketAddress)
    | none => match Net.IPv6Addr.ofString options.host with
      | some address => pure (.v6 ⟨address, options.port.toUInt16⟩)
      | none => do
        let addresses : Array Net.IPAddr ← (DNS.getAddrInfo options.host (toString options.port)).block
        match addresses.toList with
        | Net.IPAddr.v4 address :: _ => pure (.v4 ⟨address, options.port.toUInt16⟩)
        | Net.IPAddr.v6 address :: _ => pure (.v6 ⟨address, options.port.toUInt16⟩)
        | [] => throw <| IO.userError "Unable to resolve listen address"
  let interrupt ← Signal.Waiter.mk .sigint false
  let terminate ← Signal.Waiter.mk .sigterm false
  let interruptTask ← interrupt.wait
  let terminateTask ← terminate.wait
  try
    let running ← start ⟨options.site⟩ ⟨options.dataFile⟩ address
    try
      let host := if options.host.contains ':' then "[" ++ options.host ++ "]" else options.host
      let url := "http://" ++ host ++ ":" ++ toString running.server.address.port.toNat
      let .ok message := Codec.serialize (.object [("url", .string url), ("dataFile", .string running.storage.path.toString)])
        | throw <| IO.userError "Unable to format server address"
      let output ← IO.getStdout
      output.putStrLn message
      output.flush
      (Selectable.one #[.case (Web.Server.Native.taskSelector interruptTask) (fun _ => pure ()),
        .case (Web.Server.Native.taskSelector terminateTask) (fun _ => pure ())]).block
    finally running.close
  finally
    interrupt.stop
    terminate.stop

def main (arguments : List String) : IO UInt32 := do
  try run arguments; pure 0
  catch error => IO.eprintln (toString error); pure 1
