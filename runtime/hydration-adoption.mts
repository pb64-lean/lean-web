import { formIncludesOwner, formOwnerKey, type createRenderer } from "./dom.mjs";

type HydrationToken = ReturnType<ReturnType<typeof createRenderer>["preflightHydration"]>;

export function adoptionMessages(token: HydrationToken) {
  const covered = new Set<HydrationToken["controls"][number]>();
  const messages: unknown[] = [];
  const observation = (control: HydrationToken["controls"][number]) => Object.freeze({ serial: control.view.control!.serial + 1n, kind: "hydrateAdopt", snapshot: control.snapshot,
    inputType: "", data: null });
  for (const form of token.forms) {
    const controls = token.controls.filter(control => (control.node as HTMLInputElement).form === form.node &&
      formIncludesOwner(form.view.owner, control.view.owner, form.view.form!.descendants));
    if (!controls.length) continue;
    controls.forEach(control => covered.add(control));
    messages.push(form.view.form!.handler(Object.freeze({ kind: "hydrateAdopt", controls: Object.freeze(controls.map(control =>
      Object.freeze({ identity: control.view.control!.identity, observation: observation(control),
        ...(form.view.form!.descendants ? { owner: formOwnerKey(control.view.owner) } : {}) }))) })));
  }
  for (const control of token.controls) if (!covered.has(control)) messages.push(control.view.control!.handler(observation(control)));
  return messages.filter(message => message !== null && message !== undefined);
}
