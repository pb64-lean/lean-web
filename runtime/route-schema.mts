type Domain = "text" | "nat" | "bool";
type Piece = { readonly kind: "literal"; readonly value: string } |
  { readonly kind: "capture"; readonly domain: Domain };
interface QueryField {
  readonly name: string;
  readonly domain: Domain;
  readonly multiplicity: "required" | "optional" | "many";
}
interface SchemaCase {
  readonly pieces: readonly Piece[];
  readonly query: readonly QueryField[];
  readonly allowExtraQuery: boolean;
  readonly priority: string;
}
export interface RouteSchema {
  readonly cases: readonly SchemaCase[];
  readonly limits: { readonly bytes: string; readonly segments: string; readonly queryPairs: string };
}

function object(value: unknown, fields: readonly string[]): { [key: string]: unknown } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Expected a route schema object");
  const result = value as { [key: string]: unknown };
  const keys = Object.keys(result);
  if (keys.length !== fields.length || keys.some(key => !fields.includes(key))) throw new TypeError("Invalid route schema fields");
  return result;
}
function text(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Expected route schema text");
  return value;
}
function natural(value: unknown): string {
  const result = text(value);
  if (!/^(0|[1-9][0-9]*)$/.test(result)) throw new TypeError("Expected a route schema natural number");
  return result;
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  if (!values.includes(value as T)) throw new TypeError("Invalid route schema choice");
  return value as T;
}

export function decodeRouteSchema(input: unknown): RouteSchema {
  const value = object(input, ["cases", "limits"]);
  const limits = object(value.limits, ["bytes", "segments", "queryPairs"]);
  if (!Array.isArray(value.cases)) throw new TypeError("Expected route cases");
  const cases = value.cases.map(input => {
    const value = object(input, ["pieces", "query", "allowExtraQuery", "priority"]);
    if (!Array.isArray(value.pieces) || !Array.isArray(value.query) || typeof value.allowExtraQuery !== "boolean") {
      throw new TypeError("Invalid route case");
    }
    const pieces = value.pieces.map((input): Piece => {
      if (input?.kind === "literal") {
        const value = text(object(input, ["kind", "value"]).value);
        if (value.includes("/") || value === "." || value === "..") throw new TypeError("Invalid route literal");
        return Object.freeze({ kind: "literal", value });
      }
      const value = object(input, ["kind", "domain"]);
      return Object.freeze({ kind: choice(value.kind, ["capture"]), domain: choice(value.domain, ["text", "nat", "bool"]) });
    });
    const query = value.query.map((input): QueryField => {
      const value = object(input, ["name", "domain", "multiplicity"]);
      return Object.freeze({ name: text(value.name), domain: choice(value.domain, ["text", "nat", "bool"]),
        multiplicity: choice(value.multiplicity, ["required", "optional", "many"]) });
    });
    if (new Set(query.map(field => field.name)).size !== query.length) throw new TypeError("Duplicate route query name");
    return Object.freeze({ pieces: Object.freeze(pieces), query: Object.freeze(query),
      allowExtraQuery: value.allowExtraQuery, priority: natural(value.priority) });
  });
  return Object.freeze({ cases: Object.freeze(cases), limits: Object.freeze({
    bytes: natural(limits.bytes), segments: natural(limits.segments), queryPairs: natural(limits.queryPairs),
  }) });
}

function accepts(domain: Domain, value: string): boolean {
  return domain === "text" || (domain === "nat" ? /^(0|[1-9][0-9]*)$/.test(value) : value === "true" || value === "false");
}

export function matchesRouteSchema(schema: RouteSchema, input: string): boolean {
  if (BigInt(new TextEncoder().encode(input).byteLength) > BigInt(schema.limits.bytes)) return false;
  input = input.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "").replace(/[\t\r\n]/g, "");
  if (input.includes("#")) return false;
  const separator = input.indexOf("?");
  const path = ((separator < 0 ? input : input.slice(0, separator)) || "/").replace(/\\/g, "/");
  if (!path.startsWith("/")) return false;
  const rawSegments = path.slice(1).split("/");
  const normalized: string[] = [];
  for (let index = 0; index < rawSegments.length; index++) {
    const segment = rawSegments[index];
    const lower = segment.toLowerCase();
    if ([".", "%2e", "..", ".%2e", "%2e.", "%2e%2e"].includes(lower)) {
      if (lower !== "." && lower !== "%2e") normalized.pop();
      if (index === rawSegments.length - 1) normalized.push("");
    } else normalized.push(segment);
  }
  let segments: string[];
  const query: [string, string][] = [];
  try {
    segments = normalized.map(decodeURIComponent);
    for (const part of (separator < 0 ? "" : input.slice(separator + 1)).split("&")) {
      if (part === "") continue;
      const split = part.indexOf("=");
      const name = split < 0 ? part : part.slice(0, split);
      const value = split < 0 ? "" : part.slice(split + 1);
      query.push([decodeURIComponent(name.replace(/\+/g, " ")), decodeURIComponent(value.replace(/\+/g, " "))]);
    }
  } catch { return false; }
  if (BigInt(segments.length) > BigInt(schema.limits.segments) || BigInt(query.length) > BigInt(schema.limits.queryPairs) ||
      segments.some(segment => segment.includes("/") || segment === "." || segment === "..")) return false;
  let selected: SchemaCase | undefined;
  for (const entry of schema.cases) {
    if (entry.pieces.length === segments.length && entry.pieces.every((piece, index) =>
      piece.kind === "literal" ? piece.value === segments[index] : accepts(piece.domain, segments[index]))) {
      if (selected === undefined || BigInt(entry.priority) > BigInt(selected.priority)) selected = entry;
    }
  }
  if (selected === undefined) return false;
  if (!selected.allowExtraQuery && query.some(([name]) => !selected.query.some(field => field.name === name))) return false;
  return selected.query.every(field => {
    const values = query.filter(([name]) => name === field.name).map(([, value]) => value);
    return (field.multiplicity === "many" || (field.multiplicity === "required" ? values.length === 1 : values.length <= 1)) &&
      values.every(value => accepts(field.domain, value));
  });
}
