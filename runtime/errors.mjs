export class LeanRuntimeError extends Error {
  constructor(phase, message, source = null, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "LeanRuntimeError";
    this.phase = phase;
    this.source = source;
  }
}

let diagnosticSink = diagnostic => console.error(diagnostic.message);
let currentSource = null;

export function setDiagnosticSink(sink) {
  if (typeof sink !== "function") throw new TypeError("diagnostic sink must be a function");
  const previous = diagnosticSink;
  diagnosticSink = sink;
  return () => { diagnosticSink = previous; };
}

export function panic(defaultValue, message, source = currentSource) {
  diagnosticSink({ phase: "panic", message: String(message), source });
  return defaultValue;
}

export const lean_panic_fn = panic;
export const lean_panic_fn_borrowed = panic;

export function unreachable(source = null) {
  throw new LeanRuntimeError("execution", "unreachable code executed", source);
}

export function withSource(source, action) {
  const outerSource = currentSource;
  currentSource = source;
  try {
    return action();
  } catch (error) {
    if (error instanceof LeanRuntimeError) {
      if (error.source === null) error.source = source;
      throw error;
    }
    throw new LeanRuntimeError("execution", error instanceof Error ? error.message : String(error), source, error);
  } finally {
    currentSource = outerSource;
  }
}
