/**
 * Bridge transport (development only): the real Rust backend over HTTP, so an ordinary browser can run the app against
 * it. The other end is `src-tauri/examples/devbridge`. Chosen in `runtime.ts` when `import.meta.env.VITE_BRIDGE` is
 * '1', a compile-time constant: no production or mock build contains this file.
 *
 * The page URL carries the bridge's port and per-run token: `/?bridge=<port>&token=<hex>#/home`.
 */
import type { AnyCommandName } from './contract';
import { BackendError, toBackendError } from './errors';
import type { Transport, Unlisten } from './facade';
import type { EventMap, EventName, LockReason } from './types';

/** Bundle sentinel: this string must never appear in a build made without `VITE_BRIDGE`. */
export const BRIDGE_SENTINEL = '__EMP_BRIDGE__';

const ASSET_URL = 'emp-asset://localhost/';
const SESSION_KEY = 'emp.bridge';
/** Rust reloads its own webview this long after `vault:locked` (state.rs `reload_webview`); here the page does it. */
const LOCK_RELOAD_MS = 250;
const MAX_CALLS = 5000;

/** One finished command, for tests: `__EMP_BRIDGE__.calls`. */
export interface BridgeCall {
  command: string;
  ms: number;
  /** Error code, when it failed. */
  err?: string;
  message?: string;
}

type StreamMessage =
  | { t: 'hello'; instance: string }
  | { t: 'event'; name: string; payload: unknown }
  | { t: 'channel'; id: number; index: number; message: unknown };

/** Delivers channel messages in the order Rust sent them, as Tauri's `Channel` does. */
export class OrderedChannel {
  private next = 0;
  private readonly early = new Map<number, unknown>();

  constructor(private readonly deliver: (message: unknown) => void) {}

  receive(index: number, message: unknown): void {
    this.early.set(index, message);
    while (this.early.has(this.next)) {
      const m = this.early.get(this.next);
      this.early.delete(this.next);
      this.next += 1;
      this.deliver(m);
    }
  }
}

function connection(): { port: string; token: string } {
  const url = new URLSearchParams(window.location.search);
  const port = url.get('bridge') ?? '';
  const token = url.get('token') ?? '';
  if (/^\d{1,5}$/.test(port) && /^[0-9a-f]{64}$/.test(token)) {
    // Kept for the tab, so a navigation that drops the query still finds the bridge.
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify({ port, token }));
    return { port, token };
  }
  const kept = window.sessionStorage.getItem(SESSION_KEY);
  if (kept) return JSON.parse(kept) as { port: string; token: string };
  throw new BackendError('UNSUPPORTED', 'Open the address bridge.sh printed: this page needs ?bridge=<port>&token=<token>.');
}

type Hook = (message: { cmd: string; payload: unknown }) => { cmd: string; payload: unknown };

/** The app's own isolation hook (src-tauri/isolation/index.js), which vets every message before Rust sees it. */
async function isolationHook(): Promise<Hook> {
  const { default: source } = await import('../../src-tauri/isolation/index.js?raw');
  const scope: { __TAURI_ISOLATION_HOOK__?: Hook } = {};
  new Function('window', source)(scope);
  return scope.__TAURI_ISOLATION_HOOK__ ?? ((m) => m);
}

export async function createBridgeTransport(): Promise<Transport> {
  const { port, token } = connection();
  const base = `http://127.0.0.1:${port}`;
  const assetBase = `${base}/asset/${token}/`;
  const hook = await isolationHook();

  // Asset URLs use a scheme only the app's webview knows: they are swapped on the way in and back on the way out.
  const parse = (text: string): unknown => JSON.parse(text.replaceAll(ASSET_URL, assetBase));
  const stringify = (value: unknown): string => JSON.stringify(value).replaceAll(assetBase, ASSET_URL);

  const calls: BridgeCall[] = [];
  let inflight = 0;
  let quietSince = performance.now();

  async function post(path: string, body: BodyInit, headers: Record<string, string>): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(base + path, { method: 'POST', body, headers: { ...headers, 'x-emp-bridge-token': token } });
    } catch {
      throw new BackendError('INTERNAL', `The dev bridge on port ${port} does not answer.`);
    }
    const out = parse(await res.text()) as { ok?: unknown; err?: unknown; refused?: string };
    if (!res.ok) throw new BackendError('INTERNAL', `The dev bridge refused this request (${res.status}: ${out.refused}).`);
    if ('err' in out) throw out.err;
    return out.ok;
  }

  const postJson = (path: string, value: unknown) => post(path, stringify(value), { 'content-type': 'application/json' });

  // ── stream: backend events and channel messages

  const channels = new Map<number, OrderedChannel>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const listening = new Map<string, Promise<unknown>>();
  let instance: string | null = null;

  function onEvent<E extends EventName>(name: E, fn: (payload: EventMap[E]) => void): Unlisten {
    const set = listeners.get(name) ?? new Set();
    listeners.set(name, set);
    const handler = fn as (payload: unknown) => void;
    set.add(handler);
    return () => set.delete(handler);
  }

  async function listen<E extends EventName>(name: E, fn: (payload: EventMap[E]) => void): Promise<Unlisten> {
    const off = onEvent(name, fn);
    if (!listening.has(name)) listening.set(name, postJson('/listen', { event: name }));
    await listening.get(name);
    return off;
  }

  function receive(m: StreamMessage): void {
    if (m.t === 'channel') channels.get(m.id)?.receive(m.index, m.message);
    else if (m.t === 'event') for (const fn of Array.from(listeners.get(m.name) ?? [])) fn(m.payload);
    else if (instance === null) instance = m.instance;
    // The backend restarted (after a restore): the app would come back in a new window.
    else if (instance !== m.instance) window.location.reload();
  }

  const stream = new EventSource(`${base}/stream?token=${token}`);
  await new Promise<void>((resolve, reject) => {
    stream.onmessage = (e: MessageEvent<string>) => {
      receive(parse(e.data) as StreamMessage);
      resolve();
    };
    stream.onerror = () => reject(new BackendError('INTERNAL', `No dev bridge on port ${port}, or its token changed.`));
  });
  stream.onerror = null;

  await listen('vault:locked', (e: { reason: LockReason }) => {
    void e;
    window.setTimeout(() => window.location.reload(), LOCK_RELOAD_MS);
  });

  // ── commands

  /** Listener functions become channel ids; random, because every page of this bridge shares one stream. */
  function withChannels(req: Record<string, unknown>): Record<string, unknown> {
    const out = { ...req };
    for (const [k, v] of Object.entries(req)) {
      if (typeof v !== 'function') continue;
      const id = crypto.getRandomValues(new Uint32Array(1))[0] as number;
      channels.set(id, new OrderedChannel(v as (message: unknown) => void));
      out[k] = `__CHANNEL__:${id}`;
    }
    return out;
  }

  async function send(command: string, req: Record<string, unknown>): Promise<unknown> {
    if (command === 'asset_import_bytes') {
      const body = req.body instanceof ArrayBuffer ? new Uint8Array(req.body) : (req.body as Uint8Array<ArrayBuffer>);
      const m = hook({ cmd: command, payload: body });
      return post(`/invoke/${m.cmd}`, m.cmd === command ? body : new Uint8Array(), {
        'content-type': 'application/octet-stream',
        'x-emp-workspace': String(req.workspaceId),
        'x-emp-name': encodeURIComponent(String(req.name)),
        'x-emp-mime': String(req.mime),
      });
    }
    const m = hook({ cmd: command, payload: { req: withChannels(req) } });
    return postJson('/invoke', { cmd: m.cmd, req: (m.payload as { req?: unknown }).req ?? {} });
  }

  async function call(command: string, req: Record<string, unknown>): Promise<unknown> {
    const start = performance.now();
    inflight += 1;
    const entry: BridgeCall = { command, ms: 0 };
    try {
      return await send(command, req);
    } catch (e) {
      const err = toBackendError(e, command);
      entry.err = err.code;
      entry.message = err.message;
      throw err;
    } finally {
      inflight -= 1;
      quietSince = performance.now();
      entry.ms = Math.round((quietSince - start) * 10) / 10;
      if (calls.length >= MAX_CALLS) calls.shift();
      calls.push(entry);
    }
  }

  // ── for tests: `window.__EMP_BRIDGE__`

  const control = {
    port: Number(port),
    calls,
    /** Run any command directly. */
    invoke: (command: string, req: Record<string, unknown> = {}) => call(command, req),
    /** Resolves once no command has run for `ms`. The open stream keeps Playwright's `networkidle` from ever coming. */
    async idle(ms = 400, timeout = 30_000): Promise<void> {
      const end = performance.now() + timeout;
      while (inflight > 0 || performance.now() - quietSince < ms) {
        if (performance.now() > end) throw new Error(`still ${inflight} commands running after ${timeout} ms`);
        await new Promise((r) => setTimeout(r, 25));
      }
    },
    /** Answer the next native file dialog with these absolute paths, or cancel it with `null`. */
    dialog: (paths: string[] | null) => postJson('/test/dialog', paths ? { paths } : { cancel: true }),
    /** Drop files on the window. */
    drop: (paths: string[], x = 0, y = 0) => postJson('/test/drop', { paths, x, y }),
    /** Links, folders and files that would have opened in another program. */
    opened: () =>
      fetch(`${base}/test/opened?token=${token}`)
        .then((r) => r.json())
        .then((r: { ok: unknown }) => r.ok),
  };
  (window as unknown as Record<string, unknown>)[BRIDGE_SENTINEL] = control;

  return {
    // The app must take the same paths as on the desktop.
    kind: 'tauri',
    call: (command: AnyCommandName, req) => call(command, req),
    listen,
  };
}
