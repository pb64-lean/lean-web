import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const calls = [];
const pending = [];
const errors = [];
const activationStates = [];
const roots = {};
let cleanups = 0;

function mount(name) {
  return mountComponent(document.getElementById(name), api, name, {
    decodeProps: value => typeof value === "string" ? { ok: true, value } : { ok: false, error: "Expected text" },
    onError: error => errors.push(error.message),
    immediateRegistry: {
      ordered(args, context) {
        calls.push({ name, args, displayed: document.getElementById(name + "-log").textContent,
          active: navigator.userActivation?.isActive, owner: context.owner });
        document.getElementById(name + "-nested").click();
        return { ok: true, value: "42" };
      },
      domain: () => ({ ok: false, error: "7" }),
      malformed: () => ({ ok: true, value: "not a number" }),
      denied: () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
      pending(args, context) {
        context.onCleanup(() => { cleanups++; });
        return new Promise(resolve => pending.push({ name, args, context, resolve }));
      },
      dispose(_args, context) {
        context.onCleanup(() => { cleanups++; });
        roots[name].dispose();
        return { ok: true, value: "3" };
      },
      activation() { return { ok: true, value: navigator.userActivation?.isActive ? "1" : "0" }; },
      expired(_args, context) {
        return new Promise(resolve => {
          const timer = setTimeout(() => resolve({ ok: true, value: navigator.userActivation?.isActive ? "1" : "0" }), 6500);
          context.onCleanup(() => clearTimeout(timer));
        });
      },
    },
  });
}
roots.first = mount("first");
roots.second = mount("second");
globalThis.immediateExample = { roots, calls, pending, errors, activationStates, get cleanups() { return cleanups; } };
document.addEventListener("click", event => {
  if (event.target.id === "first-open" && !window.frameElement) {
    activationStates.push(navigator.userActivation?.isActive);
    document.getElementById("first-activation")?.click();
  }
});
