/** The canvas: the app and what it asks for, behind a token, and the page server beside it. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { watch } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addComment, answer, deleteComment, PERSON, readComments } from './comments.ts';
import { readPlain } from './files.ts';
import { commonStamp, listThings, revOf, type Thing } from './folder.ts';
import { isTrusted, trust } from './home.ts';
import { end, serve } from './http.ts';
import { hasScript, servePages } from './pages.ts';
import { Refusal } from './refusal.ts';

const APP = fileURLToPath(new URL('../dist/canvas/', import.meta.url));
const APP_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};
const MAX_BODY = 64 * 1024;
const DEBOUNCE_MS = 120;

export type Canvas = {
  url: string;
  token: string;
  /** How long nobody has needed it: no window open and nothing asked. */
  idleMs: () => number;
  close: () => Promise<void>;
};

/** `onStop`: the app was asked to end. */
export async function startCanvas(design: string, onStop = () => {}): Promise<Canvas> {
  const token = randomBytes(24).toString('base64url');
  const pages = await servePages(design, () => isTrusted(design));
  const app = await appFiles();
  const windows = new Set<ServerResponse>();
  let asked = Date.now();

  const state = async () => {
    const things = await listThings(design);
    const isKnown = await isTrusted(design);
    // Once its scripts may run, a page looks different too.
    const common = `${isKnown} ${await commonStamp(design)}`;
    return {
      name: basename(dirname(design)),
      pages: pages.base,
      things: await Promise.all(
        things.map(async (t) => ({ ...t, rev: await revOf(design, t, common) })),
      ),
      comments: await readComments(design),
      /** There are scripts, and they are off until the person allows them. */
      held: !isKnown && (await anyScript(design, things)),
    };
  };

  /** What the app can ask for, by method and address. */
  const routes: Record<string, (body: Record<string, unknown>, n: number) => unknown> = {
    'GET /api/canvas': state,
    'POST /api/comments': (body) => addComment(design, body),
    'POST /api/comments/n': (body, n) => answer(design, n, PERSON, body),
    'DELETE /api/comments/n': (_, n) => deleteComment(design, n),
    'POST /api/trust': async () => {
      await trust(design);
      tell();
    },
    'POST /api/stop': () => {
      setImmediate(onStop);
    },
  };

  const server = await serve(async (req, res, url) => {
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    const file = app.get(url.pathname);
    if (!file || req.method !== 'GET') return end(res, 404, 'not found');
    res.setHeader('Content-Security-Policy', appPolicy(pages.origin));
    res.writeHead(200, { 'Content-Type': file.type }).end(file.data);
  });

  const api = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    mayAsk(req, server.origin, token);
    asked = Date.now();
    if (req.method === 'GET' && url.pathname === '/api/events') return listen(res);
    const n = Number(/^\/api\/comments\/(\d{1,9})$/.exec(url.pathname)?.[1] ?? 0);
    const route = routes[`${req.method} ${n ? '/api/comments/n' : url.pathname}`];
    if (!route) return end(res, 404, 'not found');
    const said = req.method === 'POST' ? await bodyOf(req) : {};
    const answered = JSON.stringify((await route(said, n)) ?? { ok: true });
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(answered);
  };

  /** One line whenever something has changed; what it is, the app asks then. */
  const listen = (res: ServerResponse) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.write('\n');
    windows.add(res);
    res.on('close', () => windows.delete(res));
  };
  const tell = () => {
    for (const res of windows) res.write('\n');
  };
  const stopWatching = watchFolder(design, tell);

  return {
    url: server.origin,
    token,
    idleMs: () => (windows.size ? 0 : Date.now() - asked),
    close: async () => {
      stopWatching();
      await Promise.all([server.close(), pages.close()]);
    },
  };
}

/** The app may load itself, and frames and pictures from the page server. */
const appPolicy = (pages: string) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    `img-src data: ${pages}`,
    `frame-src ${pages}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

async function appFiles() {
  const files = new Map<string, { type: string; data: Buffer }>();
  for (const name of await readdir(APP)) {
    const type = APP_TYPES[extname(name)];
    if (type) files.set(`/${name}`, { type, data: await readFile(join(APP, name)) });
  }
  const index = files.get('/index.html');
  if (index) files.set('/', index);
  return files;
}

/** Refuse whoever is not the app: a frame comes from "null", a web site from its own address. */
function mayAsk({ headers }: IncomingMessage, origin: string, token: string): void {
  if (headers.origin !== undefined && headers.origin !== origin) {
    throw new Refusal('forbidden origin', 403);
  }
  if (!isToken(headers.authorization, token)) throw new Refusal('a token is needed', 401);
}

function isToken(header: string | undefined, token: string): boolean {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(header ?? ''), hash(`Bearer ${token}`));
}

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Refusal('too much at once', 413);
    chunks.push(chunk as Buffer);
  }
  try {
    return Object(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
  } catch {
    throw new Refusal('not JSON');
  }
}

async function anyScript(design: string, things: Thing[]): Promise<boolean> {
  for (const { kind, path } of things) {
    if (kind !== 'page') continue;
    const page = await readPlain(join(design, path, 'index.html')).catch(() => null);
    if (page && hasScript(page.toString('utf8'))) return true;
  }
  return false;
}

/** Say so once whatever changes in the folder has rested for a moment. */
function watchFolder(design: string, tell: () => void): () => void {
  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(design, { recursive: true }, (_event, name) => {
    if (name?.startsWith('.calque')) return;
    clearTimeout(timer);
    timer = setTimeout(tell, DEBOUNCE_MS);
  });
  // The canvas still asks when its window is looked at again.
  watcher.on('error', (err) => console.error('calque: watching stopped:', err));
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
