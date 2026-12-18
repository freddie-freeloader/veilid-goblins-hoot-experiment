import { wasmImports } from "./imports";
import type { SchemeNamespace, SchemePair, SchemeProcedure } from "./scheme";

function isProcedure(value: unknown): value is SchemeProcedure {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return "call" in value && typeof value.call === "function";
}

function isPair(value: unknown): value is SchemePair {
  if (typeof value !== "object" || value === null || !("reflector" in value)) {
    return false;
  }
  const reflector: unknown = value.reflector;
  if (typeof reflector !== "object" || reflector === null || !("car" in reflector)) {
    return false;
  }
  return typeof reflector.car === "function";
}

function asProcedure(value: unknown, label: string): SchemeProcedure {
  if (!isProcedure(value)) {
    throw new Error(`Hoot did not export ${label}`);
  }
  return value;
}

function asText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  // Hoot reflects some Guile strings as mutable string objects.
  if (typeof value === "object" && value !== null && "reflector" in value) {
    const reflector: unknown = value.reflector;
    if (
      typeof reflector === "object" &&
      reflector !== null &&
      "string_value" in reflector &&
      typeof reflector.string_value === "function" &&
      "toString" in value &&
      typeof value.toString === "function" &&
      value.toString() === "#<mutable-string>"
    ) {
      const text: unknown = reflector.string_value.call(reflector, value);
      if (typeof text === "string") {
        return text;
      }
    }
  }
  return "";
}

export interface GoblinsVat {
  setup(): Promise<string>;
  send(sturdyref: string, from: string, text: string): Promise<string>;
  ping(): Promise<string>;
  address(): Promise<string>;
  ingest(payload: Uint8Array): Promise<void>;
}

interface VatHandle {
  scm: unknown;
}

export async function loadGoblins(wasmUrl: string): Promise<GoblinsVat> {
  const scheme: SchemeNamespace | undefined = globalThis.Scheme;
  if (!scheme) {
    throw new Error("reflect.js did not load, so the Hoot runtime is missing");
  }
  const exported = await scheme.load_main(wasmUrl, {
    user_imports: wasmImports(),
  });
  const spawnVat = asProcedure(exported[0], "spawn-vat");
  const callWithVat = asProcedure(exported[1], "call-with-vat");
  const on = asProcedure(exported[2], "on");
  const setup = asProcedure(exported[3], "setup");
  const sendLetter = asProcedure(exported[4], "send-letter");
  const localPing = asProcedure(exported[5], "local-ping");
  const ingestBytes = asProcedure(exported[6], "ingest-bytes");
  const currentAddress = asProcedure(exported[7], "current-address");

  const [vatScm] = spawnVat.call("rosemary");
  const vat: VatHandle = { scm: vatScm };

  async function inVat(procedure: () => unknown): Promise<unknown> {
    const results = await callWithVat.call_async(vat.scm, procedure);
    if (!isPair(results)) {
      throw new Error("Hoot call-with-vat returned an unexpected value");
    }
    return results.reflector.car(results);
  }

  function whenResolved(vow: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      on.call(vow, resolve, reject);
    });
  }

  async function promiseInVat(procedure: () => unknown): Promise<unknown> {
    const returned = await inVat(() => {
      const vow = procedure();
      return whenResolved(vow);
    });
    return returned;
  }

  return {
    async setup() {
      const value = await promiseInVat(() => {
        const [vow] = setup.call();
        return vow;
      });
      const text = asText(value);
      if (text.length === 0) {
        throw new Error(`Goblins setup did not return a sturdyref (${String(value)})`);
      }
      return text;
    },
    async send(sturdyref, from, text) {
      const value = await promiseInVat(() => {
        const [vow] = sendLetter.call(sturdyref, from, text);
        return vow;
      });
      return asText(value);
    },
    async ping() {
      const value = await inVat(() => {
        const [pong] = localPing.call();
        return pong;
      });
      return asText(value);
    },
    async address() {
      const value = await inVat(() => {
        const [text] = currentAddress.call();
        return text;
      });
      return asText(value);
    },
    async ingest(payload) {
      await inVat(() => {
        ingestBytes.call(payload);
        return "ok";
      });
    },
  };
}
