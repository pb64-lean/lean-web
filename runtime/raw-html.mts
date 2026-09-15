import type { TrustedTypePolicy, TrustedTypePolicyFactory } from "trusted-types";

export interface RawSource {
  mode: "trusted" | "sanitize";
  value: string;
  sanitizer?: string;
}
export interface RawHtmlOptions {
  sanitizers?: Map<string, (value: string) => unknown> | { [name: string]: (value: string) => unknown };
  trustedTypesPolicy?: Pick<TrustedTypePolicy, "createHTML">;
  requireTrustedTypes?: boolean;
}
export interface TrustedTypesRealm {
  trustedTypes?: Pick<TrustedTypePolicyFactory, "isHTML">;
}

const containers = new Set(["div", "span", "section", "article", "aside", "header", "footer",
  "main", "nav", "figure", "figcaption", "blockquote", "address", "details", "dialog",
  "p", "pre", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot",
  "tr", "td", "th", "fieldset", "legend", "form", "label", "button", "a", "strong",
  "em", "b", "i", "u", "s", "small", "mark", "code", "samp", "kbd", "var", "sub",
  "sup", "h1", "h2", "h3", "h4", "h5", "h6"]);

export class RawHtmlError extends Error {
  declare code: string;
  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "RawHtmlError";
    this.code = code;
  }
}

export function rawHostSupported(namespace: string, tag: string) {
  return namespace === "http://www.w3.org/1999/xhtml" && containers.has(tag);
}

export function rawSource(input: unknown) {
  const value = input as RawSource;
  if (!value || !["trusted", "sanitize"].includes(value.mode) || typeof value.value !== "string" ||
    (value.mode === "sanitize" && (typeof value.sanitizer !== "string" || !value.sanitizer)))
    throw new RawHtmlError("raw-html-source", "Raw HTML needs explicit trusted input or a named sanitizer");
  return Object.freeze({ mode: value.mode, value: value.value, sanitizer: value.mode === "sanitize" ? value.sanitizer! : "" });
}

function discardPromise(value: unknown) {
  try { Promise.prototype.then.call(value, () => {}, () => {}); } catch { }
}

export function prepareRawHtml(source: ReturnType<typeof rawSource>, options: RawHtmlOptions = {}, realm: TrustedTypesRealm | null = globalThis as TrustedTypesRealm) {
  let value: string | TrustedHTML = source.value;
  if (source.mode === "sanitize") {
    const registry = options.sanitizers;
    const sanitize = registry instanceof Map ? registry.get(source.sanitizer)
      : registry && Object.hasOwn(registry, source.sanitizer) ? registry[source.sanitizer] : undefined;
    if (typeof sanitize !== "function") throw new RawHtmlError("raw-html-sanitizer", "The raw HTML sanitizer is not configured");
    try { value = sanitize(value) as string; }
    catch (cause) { throw new RawHtmlError("raw-html-rejected", "The raw HTML sanitizer rejected its input", cause); }
    if (typeof value !== "string") {
      discardPromise(value);
      throw new RawHtmlError("raw-html-result", "A raw HTML sanitizer must return text synchronously");
    }
  }
  const factory = realm?.trustedTypes;
  const policy = options.trustedTypesPolicy;
  if (policy !== undefined) {
    if (!factory) throw new RawHtmlError("raw-html-trusted-types", "Native Trusted Types support is required for an application policy");
    if (typeof policy.createHTML !== "function") throw new RawHtmlError("raw-html-policy", "The application Trusted Types policy must create HTML");
    try { value = policy.createHTML(value as string); }
    catch (cause) { throw new RawHtmlError("raw-html-policy-rejected", "The Trusted Types policy rejected raw HTML", cause); }
    if (!factory.isHTML(value)) {
      discardPromise(value);
      throw new RawHtmlError("raw-html-policy-result", "The application policy must produce genuine TrustedHTML synchronously");
    }
  } else if (options.requireTrustedTypes) {
    if (!factory) throw new RawHtmlError("raw-html-trusted-types", "Native Trusted Types support is required");
    throw new RawHtmlError("raw-html-policy", "An application Trusted Types policy is required");
  }
  return Object.freeze({ value, text: String(value) });
}

export function rawHtmlMatches(node: Element, value: ReturnType<typeof prepareRawHtml>): boolean {
  const expected = node.cloneNode(false) as Element;
  expected.innerHTML = value.value as string;
  const withoutComments = (root: Node) => {
    for (const child of [...root.childNodes]) {
      if (child.nodeType === 8) child.remove();
      else withoutComments(child);
    }
    if (root.nodeType === 1 && (root as Element).namespaceURI === "http://www.w3.org/1999/xhtml" &&
        (root as Element).localName === "template") withoutComments((root as HTMLTemplateElement).content);
  };
  withoutComments(expected);
  const actual = node.cloneNode(true);
  withoutComments(actual);
  return actual.isEqualNode(expected);
}
