import type { Owner, Outcome } from "../../runtime/effects.mjs";
import type { ImmediateContext } from "../../runtime/immediate.mjs";

import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const calls: {name: string; args: string; displayed: string | null; active: boolean | undefined; owner: Owner}[] = [];
const pending: {name: string; args: string; context: ImmediateContext; resolve(value: Outcome<string, string>): void}[] = [];
const errors: string[] = [];
const activationStates: (boolean | undefined)[] = [];
const roots: {[name: string]: ReturnType<typeof mountComponent>} = {};
let cleanups = 0;

function mount(name: string) {
  return mountComponent(document.getElementById(name)!, api, name, {
    decodeProps: (value: unknown) => typeof value === "string" ? { ok: true, value } : { ok: false, error: "Expected text" },
    onError: (error: unknown) => errors.push((error as Error).message),
    immediateRegistry: {
      ordered(args: string, context: ImmediateContext) {
        calls.push({ name, args, displayed: document.getElementById(name + "-log")!.textContent,
          active: navigator.userActivation?.isActive, owner: context.owner! });
        document.getElementById(name + "-nested")!.click();
        return { ok: true, value: "42" };
      },
      domain: () => ({ ok: false, error: "7" }),
      malformed: () => ({ ok: true, value: "not a number" }),
      denied: () => Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
      pending(args: string, context: ImmediateContext) {
        context.onCleanup(() => { cleanups++; });
        return new Promise<Outcome<string, string>>(resolve => pending.push({ name, args, context, resolve }));
      },
      dispose(_args: string, context: ImmediateContext) {
        context.onCleanup(() => { cleanups++; });
        roots[name].dispose();
        return { ok: true, value: "3" };
      },
      activation() { return { ok: true, value: navigator.userActivation?.isActive ? "1" : "0" }; },
      expired(_args: string, context: ImmediateContext) {
        return new Promise<Outcome<string, string>>(resolve => {
          const timer = setTimeout(() => resolve({ ok: true, value: navigator.userActivation?.isActive ? "1" : "0" }), 6500);
          context.onCleanup(() => clearTimeout(timer));
        });
      },
    },
  });
}
roots.first = mount("first");
roots.second = mount("second");
const fixtureState = { roots, calls, pending, errors, activationStates, get cleanups() { return cleanups; } };
declare global { var immediateExample: typeof fixtureState; }
globalThis.immediateExample = fixtureState;
document.addEventListener("click", event => {
  if ((event.target as Element).id === "first-open" && !window.frameElement) {
    activationStates.push(navigator.userActivation?.isActive);
    document.getElementById("first-activation")?.click();
  }
});
