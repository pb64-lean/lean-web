const containers = new Set(["div", "span", "section", "article", "aside", "header", "footer",
  "main", "nav", "figure", "figcaption", "blockquote", "address", "details", "dialog",
  "p", "pre", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody", "tfoot",
  "tr", "td", "th", "fieldset", "legend", "form", "label", "button", "a", "strong",
  "em", "b", "i", "u", "s", "small", "mark", "code", "samp", "kbd", "var", "sub",
  "sup", "h1", "h2", "h3", "h4", "h5", "h6"]);

export class RawHtmlError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "RawHtmlError";
    this.code = code;
  }
}

export function rawHostSupported(namespace, tag) {
  return namespace === "http://www.w3.org/1999/xhtml" && containers.has(tag);
}

export function rawSource(value) {
  if (!value || !["trusted", "sanitize"].includes(value.mode) || typeof value.value !== "string" ||
    (value.mode === "sanitize" && (typeof value.sanitizer !== "string" || !value.sanitizer)))
    throw new RawHtmlError("raw-html-source", "Raw HTML needs explicit trusted input or a named sanitizer");
  return Object.freeze({ mode: value.mode, value: value.value, sanitizer: value.mode === "sanitize" ? value.sanitizer : "" });
}

function discardPromise(value) {
  try { Promise.prototype.then.call(value, () => {}, () => {}); } catch { }
}

export function prepareRawHtml(source, options = {}, realm = globalThis) {
  let value = source.value;
  if (source.mode === "sanitize") {
    const registry = options.sanitizers;
    const sanitize = registry instanceof Map ? registry.get(source.sanitizer)
      : registry && Object.hasOwn(registry, source.sanitizer) ? registry[source.sanitizer] : undefined;
    if (typeof sanitize !== "function") throw new RawHtmlError("raw-html-sanitizer", "The raw HTML sanitizer is not configured");
    try { value = sanitize(value); }
    catch (cause) { throw new RawHtmlError("raw-html-rejected", "The raw HTML sanitizer rejected its input", cause); }
    if (typeof value !== "string") {
      discardPromise(value);
      throw new RawHtmlError("raw-html-result", "A raw HTML sanitizer must return text synchronously");
    }
  }
  const factory = realm?.trustedTypes;
  if (factory) {
    const policy = options.trustedTypesPolicy;
    if (typeof policy?.createHTML !== "function") throw new RawHtmlError("raw-html-policy", "Raw HTML requires an application Trusted Types policy");
    try { value = policy.createHTML(value); }
    catch (cause) { throw new RawHtmlError("raw-html-policy-rejected", "The Trusted Types policy rejected raw HTML", cause); }
    if (!factory.isHTML(value)) {
      discardPromise(value);
      throw new RawHtmlError("raw-html-policy-result", "The application policy must produce genuine TrustedHTML synchronously");
    }
  } else if (options.requireTrustedTypes) {
    throw new RawHtmlError("raw-html-trusted-types", "Native Trusted Types support is required");
  }
  return Object.freeze({ value, text: String(value) });
}
