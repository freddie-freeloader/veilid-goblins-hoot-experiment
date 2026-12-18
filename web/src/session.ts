import { bridge } from "./bridge";
import { loadGoblins, type GoblinsVat } from "./goblins/runtime";
import { startVeilid } from "./veilid/node";
import { errorText } from "./veilid/bytes";

export type LayerState = "idle" | "starting" | "ready" | "failed";

export interface SessionHooks {
  log(source: string, text: string): void;
  onGoblins(state: LayerState, detail: string): void;
  onVeilid(state: LayerState, detail: string): void;
  onAddress(address: string): void;
  onLetter(from: string, text: string): void;
}

export interface RunningSession {
  send(sturdyref: string, from: string, text: string): Promise<string>;
  refreshAddress(): Promise<string>;
}

function withTimeout<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(label));
    }, ms);
    work.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(errorText(error)));
      },
    );
  });
}

export async function startSession(hooks: SessionHooks): Promise<RunningSession> {
  bridge.log = (source, text) => {
    hooks.log(source, text);
  };
  bridge.onLetter = (from, text) => {
    hooks.onLetter(from, text);
  };

  hooks.onGoblins("starting", "loading rosemary.wasm");
  hooks.log("hoot", "loading the compiled Goblins module");
  const goblins: GoblinsVat = await loadGoblins("/rosemary.wasm");
  hooks.log("hoot", "Wasm module instantiated");

  const queued: Uint8Array[] = [];
  let ready = false;

  hooks.onVeilid("starting", "starting veilid-wasm");
  const veilidDone = startVeilid({
    onLog(text) {
      hooks.log("veilid", text);
    },
    onRoute(route) {
      bridge.route = route;
      hooks.onVeilid("ready", `route ${route.length} chars`);
      if (ready) {
        void goblins.address().then((address) => {
          hooks.onAddress(address);
          hooks.log("goblins", "sturdyref refreshed with the current route");
        });
      }
    },
    onMessage(payload) {
      if (!ready) {
        queued.push(payload);
        return;
      }
      void goblins.ingest(payload).catch((error: unknown) => {
        hooks.log("bridge", `ingest failed: ${errorText(error)}`);
      });
    },
    onState(state) {
      if (state === "route-failed") {
        hooks.onVeilid("failed", "node is up, but no private route was allocated");
        return;
      }
      if (bridge.route.length === 0) {
        hooks.onVeilid("starting", state);
      }
    },
  }).catch((error: unknown) => {
    hooks.onVeilid("failed", errorText(error));
    hooks.log("veilid", errorText(error));
  });

  await veilidDone;

  hooks.log("goblins", "registering the letterbox");
  const address = await goblins.setup();
  const ping = await goblins.ping();
  hooks.log("goblins", `letterbox answered ${ping}`);
  hooks.onGoblins("ready", ping);
  hooks.onAddress(address);
  ready = true;

  for (const payload of queued) {
    await goblins.ingest(payload);
  }

  return {
    send(sturdyref, from, text) {
      return withTimeout(
        goblins.send(sturdyref, from, text),
        30000,
        "no reply after 30s. The peer route may be unreachable, or CapTP did not finish.",
      );
    },
    refreshAddress() {
      return goblins.address();
    },
  };
}
