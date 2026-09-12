import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
import { createRouter } from "../../runtime/router.mjs";
import "./style.css";

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const host = document.getElementById("app");
const errors = [];
let returnFocus;
let confirmReturnFocus;
const topDialog = () => [...document.querySelectorAll("[data-dialog]")].at(-1);
const focusable = node => [...node.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')]
  .filter(item => item.getClientRects().length);
const later = callback => queueMicrotask(callback);
function output(value) {
  if (value.startsWith("route:")) {
    const path = value.slice(6);
    router.navigate(path);
    document.title = `${document.querySelector("h1")?.textContent ?? "Workspace"} · Harbor`;
    later(() => document.querySelector("h1")?.focus());
  } else if (value.startsWith("layout:")) {
    try { localStorage.setItem("harbor.layout", value.slice(7)); } catch {}
  } else if (value === "dialog-opened") {
    returnFocus = document.activeElement;
    later(() => document.getElementById("task-title")?.focus());
  } else if (value === "confirm-opened") {
    confirmReturnFocus = document.activeElement;
    later(() => focusable(topDialog())[0]?.focus());
  } else if (value === "confirm-closed") {
    later(() => { if (confirmReturnFocus?.isConnected) confirmReturnFocus.focus(); });
  } else if (value === "dialog-closed") {
    later(() => { if (returnFocus?.isConnected) returnFocus.focus(); else document.querySelector("h1")?.focus(); });
  }
}
const app = mountComponent(host, api, api.props(location.pathname, today()), {
  effects: { "Web.Examples.Workspace.provider": {} },
  decodeProps: value => ({ ok: true, value }), onOutput: output,
  onError(error) { errors.push(String(error)); },
});
try { if (localStorage.getItem("harbor.layout") === "board") app.send(api.setLayout("board")); } catch {}
const router = createRouter(window, { parse: target => ({ ok: true, value: api.routeSupported(target) ? target : null }),
  focus: () => document.querySelector("h1"), onError: error => errors.push(String(error)) });
const stopRouter = router.subscribe(location => {
  app.updateProps(api.props(location.target, today()));
  document.title = `${document.querySelector("h1")?.textContent ?? "Workspace"} · Harbor`;
  router.commit(location.sequence);
});
document.addEventListener("keydown", event => {
  const dialog = topDialog();
  if (dialog) {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      app.send(dialog.getAttribute("role") === "alertdialog" ? api.closeDelete() : api.closeEditor());
    } else if (event.key === "Tab") {
      const targets = focusable(dialog);
      if (!targets.length) { event.preventDefault(); return; }
      const first = targets[0], last = targets.at(-1);
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    }
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); document.getElementById("global-search")?.focus(); return; }
  if (event.target.closest("input,textarea,select,[contenteditable=true]") || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "/") { event.preventDefault(); document.getElementById("global-search")?.focus(); }
  if (event.key.toLowerCase() === "n") { event.preventDefault(); app.send(api.newTask()); }
}, { capture: true });
const observer = new MutationObserver(() => {
  const dialog = topDialog();
  document.body.classList.toggle("dialog-open", Boolean(dialog));
  for (const node of document.querySelectorAll(".sidebar,.workspace-main")) node.inert = Boolean(dialog);
  for (const node of document.querySelectorAll("[data-dialog]")) node.inert = node !== dialog;
});
observer.observe(host, { childList: true, subtree: true });
globalThis.harbor = { app, api, errors };
addEventListener("pagehide", event => { if (!event.persisted) { observer.disconnect(); stopRouter(); router.dispose(); app.dispose(); } });
