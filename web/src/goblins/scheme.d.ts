export interface SchemeProcedure {
  call(...args: unknown[]): unknown[];
  call_async(...args: unknown[]): Promise<unknown>;
}

export interface SchemePair {
  reflector: {
    car(value: SchemePair): unknown;
  };
}

export interface SchemeNamespace {
  load_main(
    source: string,
    options?: { user_imports?: Record<string, unknown> },
  ): Promise<unknown[]>;
}

declare global {
  var Scheme: SchemeNamespace | undefined;
}
