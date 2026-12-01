import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { LoggedOp } from '../shared/ops.ts';
import { isPrivate } from '../shared/ops.ts';
import type { ToClient } from '../shared/protocol.ts';
import { Store } from './store.ts';

interface Peer { ws: WebSocket; user: string; deviceId: string; label: string; alive: boolean }

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2',
};

export function startServer(options: { dbPath: string; port: number; dist?: string; heartbeatMs?: number }): Promise<{
  port: number; store: Store; stop: () => Promise<void>;
}> {
  const store = new Store(options.dbPath);
  const peers = new Set<Peer>();
  const http: Server = createServer((req, res) => {
    void (async () => {
      if (req.method === 'POST' && req.url === '/api/sign-in') {
        const body = await readJson(req);
        const token = typeof body?.user === 'string' ? store.signIn(body.user) : null;
        res.writeHead(token ? 200 : 400, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(token ? { token } : { error: 'Unknown person' }));
      }
      const file = options.dist ? staticFile(options.dist, req.url ?? '/') : null;
      if (!file) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(res);
    })().catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
  });

  const wss = new WebSocketServer({
    server: http, path: '/sync', maxPayload: 1_000_000,
    verifyClient: ({ origin, req }: { origin?: string; req: IncomingMessage }) =>
      !origin || URL.parse(origin)?.host === req.headers.host,
  });

  const send = (ws: WebSocket, message: ToClient) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const devicesOf = (user: string) =>
    store.devices(user, new Set([...peers].filter((p) => p.user === user).map((p) => p.deviceId)));
  const tellDevices = (user: string) => {
    for (const p of peers) if (p.user === user) send(p.ws, { t: 'devices', devices: devicesOf(user) });
  };

  wss.on('connection', (ws) => {
    let peer: Peer | null = null;
    let clean = false;

    ws.on('pong', () => { if (peer) peer.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      if (!peer) return;
      peers.delete(peer);
      store.heard(peer.user, peer.deviceId, peer.label, clean);
      tellDevices(peer.user);
    });
    ws.on('message', (data) => {
      let m: any;
      try { m = JSON.parse(String(data)); } catch { return ws.terminate(); }

      if (!peer) {
        const user = m?.t === 'hello' && typeof m.token === 'string' ? store.userOf(m.token) : null;
        const ok = user && typeof m.deviceId === 'string' && m.deviceId.length <= 64
          && typeof m.label === 'string' && m.label.length <= 40 && Number.isSafeInteger(m.after);
        if (!ok) { send(ws, { t: 'denied' }); return ws.close(); }
        peer = { ws, user, deviceId: m.deviceId, label: m.label, alive: true };
        peers.add(peer);
        store.heard(user, peer.deviceId, peer.label, false);
        send(ws, {
          t: 'welcome', user, role: store.roleOf(user)!, ops: store.since(m.after, user),
          head: store.head(), devices: devicesOf(user), members: store.members(),
        });
        return tellDevices(user);
      }

      if (m?.t === 'push' && Array.isArray(m.ops) && m.ops.length <= 500) {
        clean = false;
        const logged: LoggedOp[] = [];
        const known: string[] = [];
        for (const input of m.ops) {
          const outcome = store.append(input, peer.user, peer.label);
          if (outcome.kind === 'logged') logged.push(outcome.op);
          else if (outcome.kind === 'known') known.push(input.id);
          else if (typeof input?.id === 'string') send(ws, { t: 'reject', id: input.id, reason: outcome.reason });
        }
        if (known.length) send(ws, { t: 'ack', ids: known });
        for (const p of peers) {
          const ops = logged.filter((o) => !isPrivate(o.key) || o.user === p.user);
          if (ops.length) send(p.ws, { t: 'ops', ops });
        }
      } else if (m?.t === 'bye') {
        clean = true;
      } else if (m?.t === 'setRole' && store.setRole(peer.user, m.user, m.role)) {
        for (const p of peers) send(p.ws, { t: 'members', role: store.roleOf(p.user)!, members: store.members() });
      }
    });
  });

  // A laptop that loses power never closes its socket, so silence has to count as leaving.
  const heartbeat = setInterval(() => {
    for (const p of peers) {
      if (!p.alive) { p.ws.terminate(); continue; }
      p.alive = false;
      p.ws.ping();
    }
  }, options.heartbeatMs ?? 10_000);

  return new Promise((done, fail) => {
    http.once('error', fail);
    http.listen(options.port, () => done({
      port: (http.address() as { port: number }).port,
      store,
      stop: () => new Promise((stopped) => {
        clearInterval(heartbeat);
        const closing = [...wss.clients].map((c) => new Promise((r) => { c.once('close', r); c.terminate(); }));
        void Promise.all(closing).then(() => wss.close(() => http.close(() => { store.close(); stopped(); })));
      }),
    }));
  });
}

async function readJson(req: IncomingMessage): Promise<any> {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 10_000) throw new Error('too large');
  }
  return JSON.parse(text);
}

function staticFile(dist: string, url: string): string | null {
  const root = resolve(dist);
  const path = resolve(join(root, decodeURIComponent(url.split('?')[0]!)));
  if (path !== root && !path.startsWith(root + sep)) return null;
  if (existsSync(path) && statSync(path).isFile()) return path;
  // A missing script must not come back as a page, or it would be cached as one.
  if (extname(path)) return null;
  const index = join(root, 'index.html');
  return existsSync(index) ? index : null;
}
