const prefix = "/__lean_web_dev/";
const revision = Number(new URL(import.meta.url).searchParams.get("revision") ?? 0);
const stylesheet = document.createElement("link");
stylesheet.rel = "stylesheet";
stylesheet.href = prefix + "style.css";
document.head.append(stylesheet);
const panel = document.createElement("aside");
panel.id = "lean-web-development";
panel.setAttribute("aria-label", "Development status");
const status = document.createElement("p"); status.setAttribute("role", "status");
const diagnostics = document.createElement("pre");
panel.append(status, diagnostics);
document.body.append(panel);
const events = new EventSource(prefix + "events");
events.onmessage = event => {
  const state = JSON.parse(event.data);
  status.textContent = state.status === "ready" ? `Build ${state.revision} ready; reload starts a fresh application`
    : `${state.status === "building" ? "Building" : "Build failed"}${state.revision ? `; serving build ${state.revision}` : ""}`;
  panel.dataset.status = state.status;
  diagnostics.textContent = state.diagnostics.map(value => `${value.source ? `${value.source}:${value.line}:${value.column}: ` : ""}${value.message}`).join("\n");
  if (state.status === "ready" && state.revision !== revision) {
    events.close();
    window.dispatchEvent(new Event("lean-web:reload"));
    window.location.reload();
  }
};
events.onerror = () => { status.textContent = "Development server disconnected"; };
window.addEventListener("pagehide", () => events.close(), { once: true });
