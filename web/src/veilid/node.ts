import init, {
  VeilidRoutingContext,
  veilidClient,
} from "@bmv437/veilid-wasm";
import type {
  RouteId,
  VeilidConfig,
  VeilidUpdate,
} from "@bmv437/veilid-wasm";
import { bridge } from "../bridge";
import { base64UrlToBytes, bytesToBase64Url, errorText } from "./bytes";

export interface VeilidEvents {
  onLog(text: string): void;
  onRoute(route: string): void;
  onMessage(payload: Uint8Array): void;
  onState(state: string): void;
}

const ROUTE_ATTEMPTS = 20;
const ROUTE_PAUSE_MS = 2000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function tabNamespace(): string {
  const key = "rosemary.veilid.namespace";
  const existing = window.sessionStorage.getItem(key);
  if (existing && existing.length > 0) {
    return existing;
  }
  const created = globalThis.crypto.randomUUID().replaceAll("-", "");
  window.sessionStorage.setItem(key, created);
  return created;
}

function devicePassword(): string {
  const key = "rosemary.veilid.device-password";
  const existing = window.sessionStorage.getItem(key);
  if (existing && existing.length > 0) {
    return existing;
  }
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const created = bytesToBase64Url(bytes);
  window.sessionStorage.setItem(key, created);
  return created;
}

function browserConfig(): VeilidConfig {
  const config = veilidClient.defaultConfig();
  config.programName = "rosemaryletter";
  config.namespace = tabNamespace();
  config.protectedStore.allowInsecureFallback = true;
  config.protectedStore.alwaysUseInsecureStorage = true;
  config.protectedStore.deviceEncryptionKeyPassword = devicePassword();
  config.network.upnp = false;
  config.network.privacy.requireInboundRelay = true;
  config.network.protocol.udp.enabled = false;
  config.network.protocol.tcp.connect = false;
  config.network.protocol.tcp.listen = false;
  config.network.protocol.ws.connect = true;
  config.network.protocol.ws.listen = false;
  if (window.location.protocol === "https:") {
    config.network.routingTable.bootstrap = [
      "wss://bootstrap-v1.veilid.net:5150/ws",
      "ws://bootstrap-v1.veilid.net:5150/ws",
    ];
  }
  return config;
}

export async function startVeilid(events: VeilidEvents): Promise<void> {
  await init();
  await veilidClient.initializeCore({});
  const imported = new Map<string, RouteId>();
  let routing: VeilidRoutingContext | null = null;
  let ourRouteId = "";
  let sendChain: Promise<void> = Promise.resolve();

  function rememberRoute(routeId: RouteId, blob: Uint8Array): void {
    ourRouteId = routeId.toString();
    const encoded = bytesToBase64Url(blob);
    bridge.route = encoded;
    events.onRoute(encoded);
    events.onLog(
      `private route ready (${blob.byteLength} bytes, id ${ourRouteId})`,
    );
  }

  async function allocateRoute(): Promise<boolean> {
    try {
      const allocated = await veilidClient.newCustomPrivateRoute({
        sequencing: "PreferOrdered",
        stability: "Reliable",
      });
      rememberRoute(allocated.routeId, new Uint8Array(allocated.blob));
      return true;
    } catch (error) {
      events.onLog(`private route not ready: ${errorText(error)}`);
      return false;
    }
  }

  function dropImported(dead: RouteId[]): void {
    const deadIds = new Set(dead.map((routeId) => routeId.toString()));
    for (const [blob, routeId] of imported) {
      if (deadIds.has(routeId.toString())) {
        imported.delete(blob);
        events.onLog("remote private route expired; it will be imported again");
      }
    }
  }

  function onUpdate(update: VeilidUpdate): void {
    if (update.kind === "Log") {
      if (update.logLevel === "Error" || update.logLevel === "Warn") {
        events.onLog(update.message);
      }
      return;
    }
    if (update.kind === "Attachment") {
      events.onState(update.state);
      events.onLog(
        `attachment ${update.state}, public internet ${update.publicInternetReady ? "ready" : "not ready"}, peers ${update.livePeerCount}`,
      );
      return;
    }
    if (update.kind === "AppMessage") {
      const payload = new Uint8Array(update.message);
      events.onLog(`app message ${payload.byteLength} bytes`);
      events.onMessage(payload);
      return;
    }
    if (update.kind === "RouteChange") {
      const lostOurs = update.deadRoutes.some(
        (routeId) => routeId.toString() === ourRouteId && ourRouteId.length > 0,
      );
      dropImported(update.deadRemoteRoutes);
      if (lostOurs) {
        bridge.route = "";
        events.onLog("our private route died; allocating another");
        void allocateRoute();
      }
    }
  }

  bridge.send = (route, payload) => {
    sendChain = sendChain
      .then(async () => {
        const current = routing;
        if (!current) {
          throw new Error("Veilid routing context is not ready");
        }
        const cached = imported.get(route);
        const routeId =
          cached ?? veilidClient.importRemotePrivateRoute(base64UrlToBytes(route));
        const bytes = new Uint8Array(payload);
        if (!cached) {
          imported.set(route, routeId);
        }
        await current.appMessage({ RouteId: routeId }, bytes);
      })
      .catch((error: unknown) => {
        events.onLog(`send failed: ${errorText(error)}`);
      });
  };

  const config = browserConfig();
  const bootstrap = config.network.routingTable.bootstrap.join(", ");
  events.onLog(`bootstrap ${bootstrap}`);
  if (window.location.protocol === "https:") {
    events.onLog(
      "this page is https; browsers block ws:// from it, so wss:// is tried first. veilid-wasm 0.5.6 only exposes a ws protocol switch",
    );
  }
  await veilidClient.startupCore(onUpdate, config);
  routing = new VeilidRoutingContext().withSequencing("PreferOrdered");
  await veilidClient.attach();
  events.onLog("attach requested; allocating a private route in the background");

  void (async () => {
    for (let attempt = 0; attempt < ROUTE_ATTEMPTS; attempt += 1) {
      if (bridge.route.length > 0) {
        return;
      }
      const allocated = await allocateRoute();
      if (allocated) {
        return;
      }
      await sleep(ROUTE_PAUSE_MS);
    }
    if (bridge.route.length === 0) {
      events.onLog(
        "no private route after waiting. Goblins can still deliver a letter inside this vat. A second peer needs a route.",
      );
      events.onState("route-failed");
    }
  })();
}
