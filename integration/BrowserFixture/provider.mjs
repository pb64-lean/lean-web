export function createProvider(_api, configuration) {
  const searches = configuration?.searches;
  if (!Array.isArray(searches)) throw new TypeError("Search provider requires its result array");
  return { run(query) {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const search = { query, cancelled: false, finish: value => resolve({ ok: true, value }) };
    searches.push(search);
    const timer = setTimeout(() => search.finish(`Found ${query}`), 100);
    return { promise, cancel() { search.cancelled = true; clearTimeout(timer); } };
  } };
}
