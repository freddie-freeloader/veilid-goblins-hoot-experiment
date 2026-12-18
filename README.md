# Rosemary letter

A small browser prototype for [Ophelia's Rosemaries](https://spritely.institute/): one short letter between two tabs, with each layer actually running.

- **Spritely Hoot 0.8.0** compiles the Scheme to WebAssembly.
- **Spritely Goblins 0.18.0** runs the vat and CapTP (OCapN) session.
- **`@bmv437/veilid-wasm` 0.5.6** is the network. A custom netlayer moves one CapTP message per Veilid app message.

Nothing here pretends a layer succeeded. The log says what Hoot, Goblins, and Veilid each did. "Deliver in this vat" is local CapTP (the sturdyref names this vat). "Send letter" is CapTP over Veilid, and it stays disabled until this tab has a private route.

## Build

The app is `web/`. The Wasm module is committed under `web/public/` so a machine without Guile can still `npm install` and run. Regenerate it with the scripts below.

Host toolchain, installed under `/usr/local`:

- Guile **3.0.10**. Ubuntu 24.04's Guile 3.0.9 cannot build Hoot 0.8 (`primcall-raw-representations` is missing, and `language/cps/hoot/tailify.scm` does not expand).
- Hoot **0.8.0**. Goblins 0.18's makefile calls `guild compile-wasm`. Hoot 0.9 renamed that to `hoot compile` and wants Guile 3.0.11, so this spike stays on 0.8.
- Goblins **0.18.0** sources, downloaded into `.cache/` (not installed, and not configured: that configure step wants Fibers, GnuTLS, and the websocket library, which the Hoot build does not need).

```sh
scripts/install-toolchain.sh
scripts/build-wasm.sh
cd web && npm install
npm run dev
```

Open `http://127.0.0.1:4173`. Start the node, copy the address, do the same in a second tab, paste the other address, and send a letter.

`npm test` runs Playwright against that dev server. It uses installed Google Chrome (`channel: "chrome"`), not Playwright's bundled Chromium 131, because Goblins needs WebCrypto Ed25519. Chrome 137 and newer have it. The local-vat test must pass. The two-tab test skips, and says why, when Veilid does not allocate a private route.

## How the bridge works

`scheme/rosemary.scm` is the Hoot program. It spawns one vat, one letterbox actor (`deliver` / `ping`), and `spawn-mycapn` with a single netlayer named `veilid`.

`scheme/rosemary/veilid-netlayer.scm` is that netlayer. It implements the OCapN methods Goblins already calls: `netlayer-name`, `self-location?`, `our-location`, `setup`, `connect-to`. Each session is an actor with `read-message` and `write-message`. `read-message` returns one Syrup value. `write-message` Syrup-encodes one CapTP message. There is no byte stream: Veilid app messages are datagrams, so each frame is one message.

Frame layout, big-endian:

- `RMV1`
- 32-byte Ed25519 public key (the OCapN designator, base32 in the URI)
- 16-byte session id chosen by the side that opened the session, so two simultaneous hellos stay two CapTP sessions
- UTF-8 length of the sender's route blob, then the blob, then the Syrup bytes

The shareable address is a normal OCapN sturdyref:

`ocapn://<base32-designator>.veilid/s/<swiss>?route=<base64url-blob>`

`self-location?` compares transport and designator and ignores hints, so delivering to your own address never touches Veilid. Hints are only the route string. When the route is reallocated, "Refresh address" rebuilds the URI with the same swiss number.

JavaScript (`web/src/veilid/node.ts`) starts `veilid-wasm`, attaches, and allocates a private route (`PreferOrdered`, `Reliable`, `requireInboundRelay`) in the background. The Goblins vat does not wait for that route. Wasm imports (`web/src/goblins/imports.ts`) are the seam: `veilid.ourRoute`, `veilid.send`, WebCrypto Ed25519, and `rosemary.onLetter`. Each tab stores its own Veilid `namespace` and device-encryption password in `sessionStorage`, so two tabs do not share one IndexedDB node.

Ed25519 uses WebCrypto (`crypto.subtle`), not a Scheme implementation. `crypto.getRandomValues` fills the Goblins random bytes. CapTP still signs the session location with its per-session handoff key.

## What this netlayer does not do

The Goblins WebSocket netlayer also challenges the peer to prove it holds the designator private key. This netlayer does not. The route blob in the sturdyref is the capability to deliver bytes. Anyone who has the sturdyref can send to that route. That is the same exposure as handing someone a private-route blob, and it is not a substitute for the WebSocket designator handshake.

## Browser constraints

- A page cannot listen. `requireInboundRelay` is on, TCP/UDP listen is off, and only outbound WebSocket is enabled. The default bootstrap is `ws://bootstrap-v1.veilid.net:5150/ws`.
- On `https:`, the page tries `wss://` first. veilid-wasm 0.5.6 has no separate WSS switch in `VeilidConfig`, so a published HTTPS page may fail to bootstrap. Local dev is `http://127.0.0.1`, where `ws://` is allowed.
- `newCustomPrivateRoute` returns TryAgain until the node is attached and has peers. The log records each attempt. After about 40 seconds the Veilid chip goes to "stopped" and the vat is still usable for a local letter.
- A dead route clears the address hint until a new one is allocated. Copy the address again after it refreshes.

## What was verified

On this machine, `npm test` in Google Chrome 157.0.8103.50, against `http://127.0.0.1:4173`:

- The Hoot module instantiated. The letterbox answered `pong`.
- "Deliver in this vat" put `hello from this vat` in the inbox. That path is CapTP to this vat's own sturdyref. The log did not show a Veilid send.
- `veilid-wasm` 0.5.6 started, attached to `ws://bootstrap-v1.veilid.net:5150/ws`, and allocated a private route (219 bytes, route id `VLD0:…`). The first attempts were `TryAgain: unable to allocate route until we have a valid PublicInternet network class`. Attachment then reached `AttachedFull` with public internet ready and about 30 peers.
- Two Playwright browser contexts exchanged `a letter across veilid`. Both tests passed in the same run (about 14 seconds).
- IPv6 peer sockets logged `net::ERR_ADDRESS_UNREACHABLE`. IPv4 bootstrap still attached. Those errors are from Veilid dialing peers, not from the letter failing.

Not verified:

- An `https:` page. Browsers block `ws://` there. The app tries `wss://bootstrap-v1.veilid.net:5150/ws` first, and veilid-wasm 0.5.6 has no separate WSS switch in `VeilidConfig`, so a published HTTPS page may fail to bootstrap.
- Playwright's bundled Chromium 131. `crypto.subtle.generateKey({ name: "Ed25519" })` raises `NotSupportedError: Algorithm: Unrecognized name`.

## Toolchain notes

Ubuntu 24.04's Guile is 3.0.9. Hoot 0.8 does not build on it. `scripts/install-toolchain.sh` builds Guile 3.0.10 and Hoot 0.8.0 into `/usr/local`. The new `libguile` shares a soname with Debian's, so the script adds `/usr/local/lib` to `ldconfig` and points `guile-3.0` at `/usr/local/bin/guile`. Hoot's configure searches for that versioned name.

Guile's `(srfi srfi-1)` calls `load-extension`. Hoot's `(guile)` shim does not provide it. `scripts/build-wasm.sh` copies that file into `.cache/hoot-compat`, drops the extension load, and defines the sixteen procedures that otherwise live only in `libguile`. `HOOT_LOAD_PATH` puts that copy in front of Guile's own module. Goblins is not configured or installed. The compiler reads its sources with `-L`.
