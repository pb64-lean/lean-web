export function createProvider(_api, configuration) {
  const searches = configuration?.searches;
  if (!Array.isArray(searches)) throw new TypeError("Search provider requires its result array");
  return { run(encoded, context) {
    const values = JSON.parse(encoded);
    if (!Array.isArray(values) || values.length !== 2 || values.some(value => typeof value !== "string")) {
      throw new TypeError("Invalid search operation");
    }
    let finish;
    const promise = new Promise(resolve => { finish = value => resolve({ ok: true, value }); });
    const search = { owner: context.owner, key: values[0], query: values[1], cancelled: false, finish };
    searches.push(search);
    return { promise, cancel() { search.cancelled = true; } };
  } };
}
