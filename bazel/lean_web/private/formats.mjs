import { ABI_VERSION, VIEW_FORMAT } from "../../../runtime/version.mjs";

export function hydrationSchemas(values = []) {
  if (!Array.isArray(values) || values.length > 256) throw new Error("Invalid hydration schema declarations");
  const keys = new Set();
  return values.map(value => {
    if (!value || Array.isArray(value) || typeof value !== "object" ||
        Object.keys(value).some(key => !["build", "template", "schema", "runtimeAbi", "protocol", "viewFormat"].includes(key)) ||
        [value.build, value.template].some(text => typeof text !== "string" || !text.length || text.length > 256 || /[\u0000-\u001f\u007f]/.test(text)) ||
        !Number.isSafeInteger(value.schema) || value.schema < 1 ||
        (value.runtimeAbi !== undefined && value.runtimeAbi !== ABI_VERSION) ||
        (value.protocol !== undefined && value.protocol !== 1) ||
        (value.viewFormat !== undefined && value.viewFormat !== VIEW_FORMAT)) throw new Error("Invalid hydration schema declaration");
    const key = JSON.stringify([value.build, value.template, value.schema]);
    if (keys.has(key)) throw new Error("Duplicate hydration schema declaration");
    keys.add(key);
    return { build: value.build, template: value.template, schema: value.schema,
      runtimeAbi: ABI_VERSION, protocol: 1, viewFormat: VIEW_FORMAT };
  }).sort((left, right) => JSON.stringify(left) < JSON.stringify(right) ? -1 : JSON.stringify(left) > JSON.stringify(right) ? 1 : 0);
}
