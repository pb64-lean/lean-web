export class BindingCaptureError extends RangeError {
  constructor(message: string) {super(message); this.name = "BindingCaptureError";}
}

export interface BindingCapture {
  send(value: unknown): Promise<void>;
  release(): void;
}

export interface BindingCaptureTransport {
  canControl?(): boolean;
  control(value: unknown): Promise<unknown>;
  dispatch(value: unknown): Promise<unknown>;
}

export function createBindingCaptures(client: BindingCaptureTransport, maximum: number,
  report: (error: unknown) => void) {
  if (!Number.isSafeInteger(maximum) || maximum < 0) throw new RangeError("The binding capture limit must be nonnegative");
  const active = new Set<BindingCapture>();
  const releasing = new Map<BindingCapture, () => Promise<void>>();
  const sending = new Set<BindingCapture>();
  let retry: ReturnType<typeof setTimeout> | undefined;
  let next = 0n;
  let closed = false;
  const flush = () => {
    if (closed) return;
    for (const [handle, release] of releasing) {
      if (sending.has(handle)) continue;
      sending.add(handle);
      void release().then(() => releasing.delete(handle), error => {
        if (closed) return;
        if (error !== null && typeof error === "object" && "code" in error && error.code === "overflow") {
          retry ??= setTimeout(() => {retry = undefined; flush();}, 10);
        } else report(error);
      }).finally(() => sending.delete(handle));
    }
  };
  const capture = (generation: string, binding: string, once: boolean): BindingCapture => {
    if (closed) throw new BindingCaptureError("The binding captures are disposed");
    if (active.size + releasing.size >= maximum) throw new BindingCaptureError("The browser binding capture limit was reached");
    if (client.canControl?.() === false) throw new BindingCaptureError("The application command queue cannot accept a browser binding capture");
    const token = String(++next);
    let live = true;
    let sent = false;
    const ready = client.control({kind: "capture", token, generation, binding, once});
    void ready.catch(report);
    const handle: BindingCapture = {
      async send(value) {
        if (!live || (once && sent)) return;
        const capturedValue: unknown = JSON.parse(JSON.stringify(value));
        if (once) sent = true;
        await ready;
        if (closed) return;
        try { await client.dispatch({kind: "captured", token, value: capturedValue}); }
        finally { if (once) handle.release(); }
      },
      release() {
        if (!live) return;
        live = false;
        active.delete(handle);
        if (closed) return;
        releasing.set(handle, async () => {
          try {await ready;} catch {return;}
          if (!closed) await client.control({kind: "releaseCapture", token});
        });
        flush();
      },
    };
    active.add(handle);
    return handle;
  };
  return Object.freeze({
    capture,
    retryReleases: flush,
    inspect: () => Object.freeze({active: active.size, releasing: releasing.size}),
    dispose() {
      if (closed) return;
      closed = true;
      if (retry !== undefined) clearTimeout(retry);
      for (const handle of active) handle.release();
      active.clear();
      releasing.clear();
      sending.clear();
    },
  });
}
