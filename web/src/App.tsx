import { useMemo, useState } from "react";
import { startSession, type LayerState, type RunningSession } from "./session";
import { errorText } from "./veilid/bytes";

interface LogLine {
  id: number;
  source: string;
  text: string;
}

interface Letter {
  id: number;
  from: string;
  text: string;
}

function statusLabel(state: LayerState): string {
  if (state === "idle") return "idle";
  if (state === "starting") return "starting";
  if (state === "ready") return "ready";
  return "stopped";
}

export function App() {
  const [goblins, setGoblins] = useState<LayerState>("idle");
  const [goblinsDetail, setGoblinsDetail] = useState("not started");
  const [veilid, setVeilid] = useState<LayerState>("idle");
  const [veilidDetail, setVeilidDetail] = useState("not started");
  const [log, setLog] = useState<LogLine[]>([]);
  const [letters, setLetters] = useState<Letter[]>([]);
  const [address, setAddress] = useState("");
  const [peer, setPeer] = useState("");
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [session, setSession] = useState<RunningSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState("");

  const sameVat = useMemo(
    () => address.length > 0 && peer.trim() === address,
    [address, peer],
  );

  function pushLog(source: string, line: string) {
    setLog((current) => {
      const next = [...current, { id: current.length + 1, source, text: line }];
      return next.length > 80 ? next.slice(next.length - 80) : next;
    });
  }

  async function start() {
    setBusy(true);
    setSendError("");
    try {
      const running = await startSession({
        log: pushLog,
        onGoblins(state, detail) {
          setGoblins(state);
          setGoblinsDetail(detail);
        },
        onVeilid(state, detail) {
          setVeilid(state);
          setVeilidDetail(detail);
        },
        onAddress: setAddress,
        onLetter(from, body) {
          setLetters((current) => [
            { id: current.length + 1, from, text: body },
            ...current,
          ]);
        },
      });
      setSession(running);
      pushLog("app", "ready");
    } catch (error) {
      const message = errorText(error);
      setGoblins("failed");
      setGoblinsDetail(message);
      pushLog("app", message);
    } finally {
      setBusy(false);
    }
  }

  async function copyAddress() {
    if (address.length === 0) return;
    await navigator.clipboard.writeText(address);
    pushLog("app", "address copied");
  }

  async function refreshAddress() {
    if (!session) return;
    const next = await session.refreshAddress();
    setAddress(next);
    pushLog("goblins", "address refreshed");
  }

  async function deliver(target: string) {
    if (!session) return;
    setSendError("");
    setBusy(true);
    try {
      const ack = await session.send(target, name.trim(), text.trim());
      pushLog("goblins", `deliver acknowledged: ${ack}`);
      setText("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "send failed";
      setSendError(message);
      pushLog("app", message);
    } finally {
      setBusy(false);
    }
  }

  const canWrite =
    session !== null && !busy && name.trim().length > 0 && text.trim().length > 0;
  const canSend = canWrite && peer.trim().length > 0 && (veilid === "ready" || sameVat);
  const canLocal = canWrite && address.length > 0;

  return (
    <main>
      <header>
        <p className="eyebrow">Hoot · Goblins · Veilid</p>
        <h1>Rosemary</h1>
        <p className="lede">
          A two-peer letter. Goblins actors run in a Hoot WebAssembly vat.
          Veilid carries the CapTP bytes between browsers.
        </p>
      </header>

      <section className="panel">
        <div className="status-row">
          <p data-testid="goblins-status" data-state={goblins}>
            <span>Hoot / Goblins</span>
            <strong>{statusLabel(goblins)}</strong>
            <em>{goblinsDetail}</em>
          </p>
          <p data-testid="veilid-status" data-state={veilid}>
            <span>Veilid</span>
            <strong>{statusLabel(veilid)}</strong>
            <em>{veilidDetail}</em>
          </p>
        </div>
        <button type="button" onClick={() => void start()} disabled={busy || session !== null}>
          Start
        </button>
      </section>

      <section className="panel">
        <label htmlFor="address">Your address</label>
        <textarea id="address" data-testid="address" readOnly value={address} rows={4} />
        <div className="row">
          <button type="button" onClick={() => void copyAddress()} disabled={address.length === 0}>
            Copy address
          </button>
          <button type="button" onClick={() => void refreshAddress()} disabled={session === null}>
            Refresh address
          </button>
        </div>
        <p className="note">
          The address is an OCapN sturdyref. The <code>route</code> hint is this
          tab’s Veilid private-route blob. Open a second tab, start it, and paste
          that address here.
        </p>
      </section>

      <section className="panel">
        <label htmlFor="peer">Peer address</label>
        <textarea
          id="peer"
          value={peer}
          rows={4}
          onChange={(event) => setPeer(event.target.value)}
        />
        <label htmlFor="name">Your name</label>
        <input
          id="name"
          value={name}
          maxLength={40}
          onChange={(event) => setName(event.target.value)}
        />
        <label htmlFor="letter">Letter</label>
        <textarea
          id="letter"
          value={text}
          rows={4}
          maxLength={500}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="row">
          <button
            type="button"
            disabled={!canSend}
            onClick={() => void deliver(peer.trim())}
          >
            Send letter
          </button>
          <button
            type="button"
            disabled={!canLocal}
            onClick={() => void deliver(address)}
          >
            Deliver in this vat
          </button>
        </div>
        {sameVat ? (
          <p className="note">
            This address is your own. CapTP will deliver inside this vat and will
            not send a Veilid frame.
          </p>
        ) : null}
        <p className="note" data-testid="send-error">
          {sendError}
        </p>
      </section>

      <section className="panel">
        <h2>Inbox</h2>
        <ul data-testid="inbox">
          {letters.length === 0 ? <li className="empty">No letters yet.</li> : null}
          {letters.map((letter) => (
            <li key={letter.id}>
              <strong>{letter.from}</strong>
              <span>{letter.text}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h2>Log</h2>
        <ol data-testid="log">
          {log.map((line) => (
            <li key={line.id}>
              <span>{line.source}</span>
              {line.text}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
