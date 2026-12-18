import { createWasmWindow, WASM_WINDOW_EXTENSION } from "./wasm-window.mjs";
import { createRouter, createNavigationInterpreter, RouterError, type Router, type RouterOptions, type RouterContext, type RouteSnapshot } from "./router.mjs";

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const equal = (actual: unknown, expected: unknown, message: string) => assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const parse = (target: string) => ({ ok: true as const, value: /^\/projects\/[0-9]+(?:\?|$)/.test(target) ? target : null });
const exception = (action: () => unknown, code: string) => {
  try { action(); } catch (error) { assert(error instanceof RouterError && error.code === code, `expected ${code}: ${error}`); return; }
  throw new Error(`expected ${code}`);
};

export async function runRouterTests() {
  const original = { href: location.href, state: history.state, scroll: history.scrollRestoration };
  const cases = [];
  const controllers: Router<string | null>[] = [];
  const make = (options: RouterOptions<string | null> = {}) => {
    const router = createRouter(window, { parse, focus: () => document.getElementById("title"), ...options });
    controllers.push(router);
    return router;
  };
  const setPath = (target: string) => history.replaceState(null, "", target);
  document.body.innerHTML = '<main id="host"><h1 id="title" tabindex="-1">Route</h1><input id="edit"><nav id="links"></nav><div id="spacer"></div><section id="section" tabindex="-1">Section</section><div id="footer-space"></div></main>';
  try {
    history.replaceState({draft: "saved"}, "", "/projects/1?tag=a&tag=b#initial");
    const router = make();
    equal(router.current().target, "/projects/1?tag=a&tag=b", "initial target");
    equal(router.current().fragment, "initial", "initial fragment");
    const seen: RouteSnapshot<string | null>[] = [];
    const stop = router.subscribe(value => seen.push(value));
    const initialSequence = router.current().sequence;
    equal(seen.length, 1, "initial subscription");
    equal(history.scrollRestoration, "manual", "manual restoration while subscribed");
    const count = history.length;
    const previousState = JSON.stringify(history.state);
    const replaceHash = createWasmWindow(window).hostModule.extensions.get(WASM_WINDOW_EXTENSION)!;
    await replaceHash(JSON.stringify(["hash.set", "section", true]), new AbortController());
    equal(history.length, count, "replacing a hash keeps the current entry");
    equal(history.state.userState.draft, "saved", "hash replacement preserves user state");
    equal(JSON.stringify(history.state), previousState, "hash replacement preserves router metadata");
    equal(router.current().href, location.href, "hash replacement updates the router URL");
    equal(router.current().fragment, "section", "hash replacement updates the router fragment");
    equal(seen.length, 2, "one notification for the replacement");
    assert(router.navigate("/projects/2", { fragment: "a+b 🦀" }).ok, "push succeeds");
    equal(history.length, count + 1, "push adds entry");
    equal(router.current().fragment, "a+b 🦀", "decoded fragment preserves plus");
    assert(location.hash.includes("%2B") && location.hash.includes("%F0%9F%A6%80"), "fragment encoding");
    assert(router.navigate("/projects/3", { mode: "replace", fragment: "" }).ok, "replace succeeds");
    equal(history.length, count + 1, "replace retains length");
    equal(router.current().fragment, "", "empty fragment retained");
    assert(!router.navigate("/projects/4#%FF").ok, "invalid fragment rejected");
    assert(!router.navigate("https://example.invalid/").ok, "external navigation rejected");
    equal(router.current().target, "/projects/3", "failed navigation preserves target");
    equal(router.commit(initialSequence), false, "old commit ignored");
    const notifications = seen.length;
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    equal(seen.length, notifications, "duplicate native notifications ignored");
    stop();
    equal(router.active, false, "last listener detaches");
    equal(history.scrollRestoration, original.scroll, "scroll policy restored");
    const inactiveSequence = router.current().sequence;
    setPath("/projects/4");
    equal(router.current().target, "/projects/4", "inactive snapshot is current");
    const stopAgain = router.subscribe(() => {});
    assert(router.current().sequence > inactiveSequence, "reattachment advances sequence");
    equal(router.commit(inactiveSequence), false, "old mount commit ignored");
    stopAgain();
    router.dispose();
    cases.push("initial URL, history modes, fragments and stale commits");

    setPath("/projects/10");
    const restoration = make();
    const stopRestore = restoration.subscribe(() => {});
    document.getElementById("edit")!.focus({ preventScroll: true });
    await frame();
    window.scrollTo(0, 300);
    await frame();
    equal(window.scrollY, 300, "starting scroll position");
    assert(restoration.navigate("/projects/11").ok, "restoration push");
    restoration.commit(restoration.current().sequence);
    equal(document.activeElement!.id, "title", "navigation focus");
    equal(window.scrollY, 0, "navigation scroll");
    document.getElementById("section")!.focus({ preventScroll: true });
    await frame();
    window.scrollTo(0, 500);
    await frame();
    const traverse = (direction: "back" | "forward") => new Promise<void>(resolve => {
      const before = restoration.current().sequence;
      const listener = () => {
        if (restoration.current().sequence > before) { window.removeEventListener("popstate", listener); resolve(); }
      };
      window.addEventListener("popstate", listener);
      history[direction]();
    });
    await traverse("back");
    restoration.commit(restoration.current().sequence);
    await frame();
    equal(restoration.current().target, "/projects/10", "back target");
    equal(document.activeElement!.id, "edit", "back focus restored");
    equal(window.scrollY, 300, "back scroll restored");
    await traverse("forward");
    restoration.commit(restoration.current().sequence);
    await frame();
    equal(document.activeElement!.id, "section", "forward focus restored");
    equal(window.scrollY, 500, "forward scroll restored");
    restoration.navigate("/projects/11", { fragment: "section" });
    restoration.commit(restoration.current().sequence);
    assert(window.scrollY > 1000, "fragment scroll after commit");
    stopRestore();
    restoration.dispose();
    cases.push("back and forward focus and scroll restoration");

    setPath("/projects/20");
    const failures: string[] = [];
    const clickRouter = make({ host: document.getElementById("host"), onError: error => failures.push((error as RouterError).code) });
    const stopClick = clickRouter.subscribe(() => {});
    const links = document.getElementById("links")!;
    let caught: boolean | undefined;
    const contain = (event: MouseEvent) => { caught = event.defaultPrevented; event.preventDefault(); };
    document.addEventListener("click", contain);
    const click = (attributes: {[name: string]: string | null | undefined} = {}, eventOptions: MouseEventInit = {}, parent: HTMLElement | ShadowRoot = links) => {
      const anchor = document.createElement("a");
      anchor.textContent = "Navigate";
      anchor.setAttribute("href", "/projects/21");
      anchor.setAttribute("data-web-route", "");
      for (const [name, value] of Object.entries(attributes)) value === null ? anchor.removeAttribute(name) : anchor.setAttribute(name, value!);
      parent.append(anchor);
      caught = undefined;
      anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, button: 0, ...eventOptions }));
      anchor.remove();
      return caught;
    };
    try {
      equal(click(), true, "eligible click intercepted");
      const before = clickRouter.current().sequence;
      for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) equal(click({}, { [modifier]: true }), false, modifier);
      equal(click({}, { button: 1 }), false, "middle button");
      for (const attributes of [{ target: "_blank" }, { download: "" }, { ping: "/ping" }, { rel: "external" },
        { href: "https://example.invalid/" }, { "data-web-route": null }, { href: "/missing" }, { "data-web-router": "off" }]) {
        equal(click(attributes), false, JSON.stringify(attributes));
      }
      equal(clickRouter.current().sequence, before, "ineligible clicks leave history unchanged");
      const base = document.createElement("base");
      base.target = "_blank";
      document.head.append(base);
      equal(click(), false, "base target honored");
      equal(click({ target: "_self" }), true, "explicit self overrides base target");
      base.remove();
      const outside = document.createElement("div");
      document.body.append(outside);
      equal(click({}, {}, outside), false, "outside application host");
      outside.remove();
      const nested = document.createElement("div");
      nested.dataset.webRouter = "off";
      links.append(nested);
      equal(click({}, {}, nested), false, "ancestor opt-out");
      nested.remove();
      const shadowHost = document.createElement("div");
      links.append(shadowHost);
      equal(click({}, {}, shadowHost.attachShadow({ mode: "open" })), true, "composed shadow anchor");
      shadowHost.remove();
      const prevent = (event: Event) => event.preventDefault();
      links.addEventListener("click", prevent);
      const oldSequence = clickRouter.current().sequence;
      equal(click(), true, "earlier cancellation retained");
      equal(clickRouter.current().sequence, oldSequence, "earlier cancellation does not navigate");
      links.removeEventListener("click", prevent);
      equal(failures.length, 0, "ordinary native clicks do not report failures");
    } finally { document.removeEventListener("click", contain); stopClick(); clickRouter.dispose(); }
    cases.push("eligible links, modifiers, native navigation and shadow paths");

    setPath("/projects/30");
    let throwing = false;
    const faulty = make({ parse: target => { if (throwing) throw new Error("parser exploded"); return parse(target); } });
    const stateBefore = history.state;
    throwing = true;
    exception(() => faulty.subscribe(() => {}), "parser-failed");
    equal(faulty.active, false, "failed attachment inactive");
    equal(history.state, stateBefore, "failed parser does not wrap history");
    equal(history.scrollRestoration, original.scroll, "failed parser does not change scroll policy");
    const shared = make();
    let deliveries = 0;
    const first = shared.subscribe(() => deliveries++);
    const second = shared.subscribe(() => deliveries++);
    exception(() => make().subscribe(() => {}), "owned-history");
    first();
    assert(shared.active, "second root retains ownership");
    shared.navigate("/projects/31");
    equal(deliveries, 3, "only surviving root receives navigation");
    second();
    throwing = false;
    const stopFaulty = faulty.subscribe(() => {});
    shared.dispose();
    assert(faulty.active, "old disposal cannot stop another controller");
    const beforeFailure = location.href;
    throwing = true;
    const failedNavigation = faulty.navigate("/projects/32");
    equal(!failedNavigation.ok && (failedNavigation.error as RouterError).code, "parser-failed", "throwing parser returns structured navigation error");
    equal(location.href, beforeFailure, "throwing parser preserves URL");
    stopFaulty();
    faulty.dispose();
    const listenerFailure = make();
    try { listenerFailure.subscribe(() => { throw new Error("listener failed"); }); } catch (error) { equal((error as Error).message, "listener failed", "listener error"); }
    equal(listenerFailure.active, false, "failed initial listener detaches");
    listenerFailure.dispose();
    history.replaceState({ draft: { text: "kept" } }, "", "/projects/33");
    for (let index = 0; index < 12; index++) {
      const repeated = make();
      repeated.subscribe(() => {});
      repeated.dispose();
      equal(history.state.userState.draft.text, "kept", "user history state preserved between sessions");
      equal(history.state.userState.__leanWebRouter, undefined, "one history wrapper across sessions");
    }
    const traversalOwner = make();
    traversalOwner.subscribe(() => {});
    traversalOwner.navigate("/projects/34");
    traversalOwner.dispose();
    const replacementOwner = make();
    replacementOwner.subscribe(() => {});
    const returned = new Promise(resolve => window.addEventListener("popstate", resolve, { once: true }));
    history.back();
    await returned;
    replacementOwner.navigate("/projects/35", { mode: "replace" });
    equal(history.state.userState.draft.text, "kept", "traversed prior entry preserves user history state");
    equal(history.state.userState.__leanWebRouter, undefined, "prior entry does not add nested wrapper");
    replacementOwner.dispose();
    cases.push("shared root lifetime and failed attachment cleanup");

    setPath("/projects/40");
    const ordered = make();
    const log: string[] = [];
    let active = true;
    let nativeEvent: MouseEvent | undefined;
    const pending: (() => void)[] = [];
    const firstTargets: string[] = [];
    const secondTargets: string[] = [];
    const context = (label: string): RouterContext => ({
      isActive: () => active,
      dispatch(event, description) {
        log.push(label + ":enter");
        description.immediate();
        log.push(label + ":exit:" + event.defaultPrevented);
        while (pending.length) pending.shift()!();
        return true;
      },
    });
    const api = { routeNavigationKind: () => "changes", routeLocationMake: (sequence: bigint, target: string) => ({ sequence, target }) };
    const interpreter = createNavigationInterpreter(api, ordered);
    let nested = false;
    const firstContext = context("first");
    const offFirst = interpreter.subscribe({}, value => {
      if (!nativeEvent || !value.ok) return;
      firstTargets.push(value.value.target);
      pending.push(() => log.push("first:reduce:" + nativeEvent!.defaultPrevented));
      if (!nested) { nested = true; ordered.navigate("/projects/42"); }
    }, firstContext);
    const offSecond = interpreter.subscribe({}, value => {
      if (nativeEvent && value.ok) {
        secondTargets.push(value.value.target);
        pending.push(() => log.push("second:reduce:" + nativeEvent!.defaultPrevented));
      }
    }, context("second"));
    const orderedLink = document.createElement("a");
    orderedLink.href = "/projects/41";
    orderedLink.dataset.webRoute = "";
    document.body.append(orderedLink);
    nativeEvent = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, button: 0 });
    orderedLink.dispatchEvent(nativeEvent);
    assert(log.includes("first:enter") && log.includes("second:enter"), "every active root guards dispatch");
    assert(log.filter(value => value.includes(":reduce:")).every(value => value.endsWith(":true")), "all reductions follow native cancellation");
    equal(ordered.current().target, "/projects/42", "nested callback updates current location");
    equal(firstTargets.join(","), "/projects/41,/projects/42", "first root sees ordered snapshots");
    equal(secondTargets.join(","), "/projects/41,/projects/42", "second root sees ordered snapshots");
    active = false;
    log.length = 0;
    orderedLink.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    assert(!log.some(value => value.includes(":enter")), "inactive operation contexts skipped");
    offFirst(); offSecond(); ordered.dispose(); orderedLink.remove();
    cases.push("nested navigation waits for native handler completion in every root");

    setPath("/projects/50");
    const deferred = make({ deferHistory: true });
    const deferredLocations: RouteSnapshot<string | null>[] = [];
    const stopDeferred = deferred.subscribe(value => deferredLocations.push(value));
    const beforeDeferred = history.length;
    const rejected = deferred.navigate("/projects/51");
    assert(rejected.ok, "deferred navigation starts");
    equal(location.pathname, "/projects/50", "pending navigation does not change the URL");
    equal(deferred.reject(deferred.current().sequence), true, "pending navigation can fail");
    equal(history.length, beforeDeferred, "failed navigation creates no history entry");
    equal(deferred.current().target, "/projects/50", "failed navigation restores the committed route");
    equal(deferredLocations.at(-1)!.action, "rollback", "rollback notifies the application to restore route props");
    deferred.commit(deferred.current().sequence);
    deferred.navigate("/projects/52");
    equal(deferred.commit(deferred.current().sequence), true, "successful deferred route commits");
    equal(location.pathname, "/projects/52", "committed route updates the URL");
    equal(history.length, beforeDeferred + 1, "successful navigation creates one history entry");
    deferred.navigate("/projects/53");
    const superseded = deferred.current().sequence;
    deferred.navigate("/projects/54");
    equal(deferred.commit(superseded), false, "an obsolete completion cannot commit history");
    equal(deferred.reject(superseded), false, "an obsolete failure cannot roll back a newer route");
    deferred.reject(deferred.current().sequence);
    deferred.commit(deferred.current().sequence);
    equal(location.pathname, "/projects/52", "failed replacement restores the last successful route");
    deferred.navigate("/projects/55");
    deferred.commit(deferred.current().sequence);
    const traversed = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    history.back();
    await traversed;
    equal(location.pathname, "/projects/52", "native history traverses before notification");
    const restored = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    deferred.reject(deferred.current().sequence);
    await restored;
    equal(location.pathname, "/projects/55", "rejected traversal restores the committed history position");
    equal(deferred.current().target, "/projects/55", "rejected traversal restores the route snapshot");
    stopDeferred();
    deferred.dispose();
    cases.push("deferred navigation, rollback, obsolete completions, and rejected history traversal");
    return cases;
  } finally {
    for (const router of controllers) router.dispose();
    history.replaceState(original.state, "", original.href);
    history.scrollRestoration = original.scroll;
    document.body.replaceChildren();
    window.scrollTo(0, 0);
  }
}
