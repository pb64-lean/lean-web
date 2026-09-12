export function createWorkspaceProvider() {
  return { run(operation) {
    if (operation !== "load" && !operation.startsWith("save:")) throw new TypeError("Unsupported workspace operation");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const promise = (async () => {
      try {
        const response = await fetch("/api/workspace", {
          method: operation === "load" ? "GET" : "POST",
          headers: operation === "load" ? { Accept: "application/json" } : { "Content-Type": "application/json", Accept: "application/json" },
          body: operation === "load" ? undefined : operation.slice(5),
          signal: controller.signal, credentials: "same-origin", cache: "no-store",
        });
        const value = await response.text();
        if (response.ok) return { ok: true, value };
        let error = "The workspace could not be saved. Try again.";
        try { const body = JSON.parse(value); if (typeof body.error === "string") error = body.error; } catch {}
        return { ok: false, error };
      } catch (error) {
        return { ok: false, error: error.name === "AbortError" ? "The request timed out. Refresh and try again."
          : "Unable to reach the workspace. Check your connection and try again." };
      } finally { clearTimeout(timeout); }
    })();
    return { promise, cancel() { clearTimeout(timeout); controller.abort(); } };
  } };
}
