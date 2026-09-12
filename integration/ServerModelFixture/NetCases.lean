import Std.Net.Addr

namespace Web.Integration.ServerModelFixture

def parseIPv4 (text : String) : String :=
  match Std.Net.IPv4Addr.ofString text with
  | none => "invalid"
  | some address => toString address ++ "|" ++ String.intercalate "," (address.octets.toArray.toList.map (toString ·.toNat))

def parseIPv6 (text : String) : String :=
  match Std.Net.IPv6Addr.ofString text with
  | none => "invalid"
  | some address => toString address ++ "|" ++ String.intercalate "," (address.segments.toArray.toList.map (toString ·.toNat))

def ipv4Inputs : List String := [
  "0.0.0.0", "127.0.0.1", "255.255.255.255", "192.0.2.1", "1.2.3.4",
  "", "127.1", "127.0.0", "127.0.0.1.2", "256.0.0.1", "01.2.3.4", "1.02.3.4",
  "1.2.003.4", "1.2.3.00", "0x7f.0.0.1", "-1.2.3.4", "+1.2.3.4", "1..3.4",
  "1.2.3.4.", ".1.2.3.4", "1.2.3.4\n", "1.2.3.4\r\n", " 1.2.3.4", "1.2.3.4 ",
  "1.2.3.4%eth0", "１.2.3.4", "1.2.3.4" ++ String.singleton (Char.ofNat 0) ++ "suffix"
]

def ipv6Inputs : List String := [
  "::", "::1", "::2", "::ffff", "1::", "1:0:0:2:0:0:3:4", "1:0:2:3:4:5:6:7",
  "1:2:3:4:5:6:7:8", "2001:0DB8:0000:0000:0000:0000:0000:0001", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
  "::ffff:192.0.2.1", "::192.0.2.1", "::ffff:0:192.0.2.1", "::0.0.0.1", "::0.0.0.2",
  "::0.0.1.0", "0:0:0:0:0:ffff:c000:201", "0:0:0:0:0:0:c000:201", "1:2:3:4:5:6:192.0.2.1",
  "fe80::1%eth0", "fe80::1%", "fe80::1%arbitrary suffix", "fe80::1%é", "::%\n",
  "", ":", ":::1", "1::2::3", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7:",
  "1:2:3:4:5:6:7:8::", "1:2:3:4:5:6::192.0.2.1", "::ffff:192.00.2.1", "::ffff:256.0.0.1",
  "::ffff:192.0.2", "::ffff:192.0.2.1:1", "12345::", "gggg::", "[::1]", "::1\n", "::1 ", " ::1",
  "::1" ++ String.singleton (Char.ofNat 0) ++ "suffix"
]

def generatedIPv6 : List String := (List.range 8).flatMap fun start =>
  (List.range (9 - start)).map fun count => String.intercalate ":" <|
    (List.range 8).map fun index => if start ≤ index && index < start + count then "0" else toString (index + 1)

def ipv4Values : Array (String × String) := ipv4Inputs.toArray.map fun text => (text, parseIPv4 text)
def ipv6Values : Array (String × String) := (ipv6Inputs ++ generatedIPv6).toArray.map fun text => (text, parseIPv6 text)

def constructedValues : Array String := #[
  toString (Std.Net.IPv4Addr.ofParts 0 1 128 255),
  toString (Std.Net.IPv6Addr.ofParts 0x2001 0x0db8 0 0 0 0 0 1),
  toString (Std.Net.IPv6Addr.ofParts 0 0 0 0 0 0xffff 0xc000 0x0201),
  toString (Std.Net.IPv6Addr.ofParts 1 0 0 2 0 0 3 4)
]

end Web.Integration.ServerModelFixture
