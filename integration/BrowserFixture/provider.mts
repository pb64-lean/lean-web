export interface Search {
  query: string;
  cancelled: boolean;
  finish: (value: string) => void;
}

type Outcome = { ok: true; value: string };

export function createProvider(_api: unknown, configuration?: { searches?: Search[] }) {
  const searches = configuration?.searches;
  if (!Array.isArray(searches)) throw new TypeError("Search provider requires its result array");
  return { run(query: string) {
    let resolve!: (value: Outcome) => void;
    const promise = new Promise<Outcome>(done => { resolve = done; });
    const search: Search = { query, cancelled: false, finish: value => resolve({ ok: true, value }) };
    searches.push(search);
    const timer = setTimeout(() => search.finish(`Found ${query}`), 100);
    return { promise, cancel() { search.cancelled = true; clearTimeout(timer); } };
  } };
}
