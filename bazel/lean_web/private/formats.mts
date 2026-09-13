import { ABI_VERSION, VIEW_FORMAT } from "../../../runtime/version.mjs";

export interface HydrationSchema {
  build: string;
  template: string;
  schema: number;
  runtimeAbi: number;
  protocol: number;
  viewFormat: number;
}

export function hydrationSchemas(values: unknown = []): HydrationSchema[] {
  if (!Array.isArray(values) || values.length > 256) throw new Error("Invalid hydration schema declarations");
  const keys = new Set<string>();
  return (values as unknown[]).map(value => {
    if (!value || Array.isArray(value) || typeof value !== "object") throw new Error("Invalid hydration schema declaration");
    const { build, template, schema, runtimeAbi, protocol, viewFormat } = value as { [field: string]: unknown };
    if (Object.keys(value).some(key => !["build", "template", "schema", "runtimeAbi", "protocol", "viewFormat"].includes(key)) ||
        typeof build !== "string" || !build.length || build.length > 256 || /[\u0000-\u001f\u007f]/.test(build) ||
        typeof template !== "string" || !template.length || template.length > 256 || /[\u0000-\u001f\u007f]/.test(template) ||
        typeof schema !== "number" || !Number.isSafeInteger(schema) || schema < 1 ||
        (runtimeAbi !== undefined && runtimeAbi !== ABI_VERSION) ||
        (protocol !== undefined && protocol !== 1) ||
        (viewFormat !== undefined && viewFormat !== VIEW_FORMAT)) throw new Error("Invalid hydration schema declaration");
    const key = JSON.stringify([build, template, schema]);
    if (keys.has(key)) throw new Error("Duplicate hydration schema declaration");
    keys.add(key);
    return { build, template, schema,
      runtimeAbi: ABI_VERSION, protocol: 1, viewFormat: VIEW_FORMAT };
  }).sort((left, right) => JSON.stringify(left) < JSON.stringify(right) ? -1 : JSON.stringify(left) > JSON.stringify(right) ? 1 : 0);
}
