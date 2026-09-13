export interface SourceLocation {
  name?: string;
  definition?: string;
  module?: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  columnEncoding?: string;
}

export interface Diagnostic {
  phase: string;
  message: string;
  source: SourceLocation | null;
}

export class LeanRuntimeError extends Error {
  declare phase: string;
  declare source: SourceLocation | null;

  constructor(phase: string, message: string, source: SourceLocation | null = null, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "LeanRuntimeError";
    this.phase = phase;
    this.source = source;
  }
}

let diagnosticSink = (diagnostic: Diagnostic) => console.error(diagnostic.message);
let currentSource: SourceLocation | null = null;

export function setDiagnosticSink(sink: (diagnostic: Diagnostic) => void) {
  if (typeof sink !== "function") throw new TypeError("diagnostic sink must be a function");
  const previous = diagnosticSink;
  diagnosticSink = sink;
  return () => { diagnosticSink = previous; };
}

export function panic<T>(defaultValue: T, message: unknown, source = currentSource): T {
  diagnosticSink({ phase: "panic", message: String(message), source });
  return defaultValue;
}

export const lean_panic_fn = panic;
export const lean_panic_fn_borrowed = panic;

export function unreachable(source: SourceLocation | null = null): never {
  throw new LeanRuntimeError("execution", "unreachable code executed", source);
}

export function withSource<T>(source: SourceLocation | null, action: () => T): T {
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
