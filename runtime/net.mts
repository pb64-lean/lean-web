import { none, some } from "./values.mjs";

function ipv4(text: string) {
  if (text.length > 15) return null;
  const parts = text.split(".");
  if (parts.length !== 4 || parts.some(part => part.length === 0 || part.length > 3 || /[^0-9]/.test(part) ||
      part.length > 1 && part[0] === "0" || Number(part) > 255)) return null;
  return parts.map(Number);
}

function ipv6(text: string) {
  if (text.includes("\0")) return null;
  const zone = text.indexOf("%");
  if (zone !== -1) {
    // libuv discards the zone suffix before parsing the IPv6 address.
    if (zone > 45) return null;
    text = text.slice(0, zone);
  }
  if (text.length > 45) return null;
  if (text.includes(".")) {
    const separator = text.lastIndexOf(":");
    if (separator === -1) return null;
    const tail = ipv4(text.slice(separator + 1));
    if (tail === null) return null;
    text = text.slice(0, separator + 1) + ((tail[0] << 8) | tail[1]).toString(16) + ":" + ((tail[2] << 8) | tail[3]).toString(16);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] === "" ? [] : halves[0].split(":");
  const right = halves.length === 1 || halves[1] === "" ? [] : halves[1].split(":");
  const parts = [...left, ...right];
  if (parts.some(part => part.length === 0 || part.length > 4 || /[^0-9a-fA-F]/.test(part))) return null;
  if (halves.length === 1) return parts.length === 8 ? parts.map(part => Number.parseInt(part, 16)) : null;
  if (parts.length >= 8) return null;
  return [...left.map(part => Number.parseInt(part, 16)), ...Array(8 - parts.length).fill(0), ...right.map(part => Number.parseInt(part, 16))];
}

export function lean_uv_pton_v4(text: string) {
  const address = ipv4(text);
  return address === null ? none : some(address);
}

export function lean_uv_pton_v6(text: string) {
  const address = ipv6(text);
  return address === null ? none : some(address);
}

export const lean_uv_ntop_v4 = (address: readonly number[]) => address.join(".");

export function lean_uv_ntop_v6(address: readonly number[]) {
  let longestStart = -1, longestLength = 1;
  for (let start = 0; start < 8;) {
    if (address[start] !== 0) { start++; continue; }
    let end = start + 1;
    while (end < 8 && address[end] === 0) end++;
    if (end - start > longestLength) { longestStart = start; longestLength = end - start; }
    start = end;
  }
  if (longestStart === 0 && (longestLength === 6 || longestLength === 5 && address[5] === 65535)) {
    const tail = [address[6] >> 8, address[6] & 255, address[7] >> 8, address[7] & 255];
    return (longestLength === 5 ? "::ffff:" : "::") + lean_uv_ntop_v4(tail);
  }
  const parts = address.map(part => part.toString(16));
  if (longestStart === -1) return parts.join(":");
  return parts.slice(0, longestStart).join(":") + "::" + parts.slice(longestStart + longestLength).join(":");
}
