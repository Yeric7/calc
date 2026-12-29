/**
 * The page server: design/ as web pages, on an address of its own and under a secret path. What
 * it gives out runs in a sandbox, as nobody, and never sees the canvas's token.
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { readPlain } from './files.ts';
import { locate } from './folder.ts';
import { end, type Listening, serve } from './http.ts';
import { Refusal } from './refusal.ts';

const HTML = 'text/html; charset=utf-8';
const SVG = 'image/svg+xml';
const TYPES: Record<string, string> = {
  html: HTML,
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  svg: SVG,
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/**
 * What a page may do. It reaches this server and Google Fonts, and nothing else. The server is
 * named because 'self' means nothing to a page that is nobody. With a nonce, for a folder from
 * elsewhere, no script runs but Calque's own.
 */
const pagePolicy = (origin: string, nonce: string | null) =>
  [
    'sandbox allow-scripts',
    `default-src ${origin} data: blob: 'unsafe-inline'`,
    `style-src ${origin} 'unsafe-inline' https://fonts.googleapis.com`,
    `font-src ${origin} data: https://fonts.gstatic.com`,
    `connect-src ${origin} data: blob:`,
    // A page from data: would be one without the bridge, and so with WebRTC.
    `frame-src ${origin}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    ...(nonce ? [`script-src 'nonce-${nonce}'`, "worker-src 'none'"] : []),
  ].join('; ');

/** A drawing is looked at, never run: no script, no network. */
const DRAWING_POLICY =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

const FRAMES = ['iframe', 'frame', 'object', 'embed'];

const BRIDGE = new URL('../dist/canvas/bridge.js', import.meta.url);

/** After the doctype, which must stay first. Only what every parser reads the same may precede it. */
const PAGE_START = /^\uFEFF?(?:\s|<!--(?!-?>)(?:(?!--)[\s\S])*-->)*<!doctype[^>]*>/i;
/** How a page's text says its shadow roots are closed: they stay open, so the bridge sees inside. */
const OPEN_ROOT = /(\bshadowrootmode\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi;

/** The page with Calque's own script as its very first; with a nonce, the only one that runs. */
export function withBridge(html: string, bridge: string, nonce: string | null): string {
  const opened = html.replace(OPEN_ROOT, '$1open');
  // Last: whatever was changed before may have made a tag of what was none.
  const page = nonce ? withoutHints(opened) : opened;
  const at = PAGE_START.exec(page)?.[0].length ?? 0;
  const tag = `<script${nonce ? ` nonce="${nonce}"` : ''}>${bridge}</script>`;
  return page.slice(0, at) + tag + page.slice(at);
}

/** Whether a page would run something of its own. */
export const hasScript = (html: string): boolean =>
  /<script\b|<[^<>]+\son[a-z]+\s*=|javascript:/i.test(html);

const LINK = /<link(?=[\t\n\f\r />])/gi;
/**
 * One attribute as a browser reads it: name, then the value in double, single or no quotes. Never a
 * `<` in a name or a bare value: nobody writes that on purpose, and it may be the next tag.
 */
const ATTRIBUTE =
  /[\t\n\f\r /]*([^\t\n\f\r />=<][^\t\n\f\r />=<]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >"'<][^\t\n\f\r ><]*)))?/y;
const TAG_END = /[\t\n\f\r /]*>/y;
/** What a page needs links for. Not preconnect, and nothing written with a character reference. */
const USEFUL = /^\s*(?:(?:stylesheet|alternate|icon|shortcut|apple-touch-icon)(?:\s+|$))+$/i;

type Rel = string | undefined;
/** One step through a tag: an attribute; undefined at its end, null when it is no proper tag. */
function stepAt(html: string, at: number): { rel: Rel; next: number } | undefined | null {
  TAG_END.lastIndex = ATTRIBUTE.lastIndex = at;
  if (TAG_END.test(html)) return undefined;
  const [, name, ...values] = ATTRIBUTE.exec(html) ?? [];
  if (!name) return null;
  const value = values.find((v) => v !== undefined) ?? '';
  return { rel: name.toLowerCase() === 'rel' ? value : undefined, next: ATTRIBUTE.lastIndex };
}

/**
 * Reads a page's link tags: whether the one whose attributes begin at a place is a useful one.
 * What follows a place is the same for every tag that is read through it, so it is read once: a
 * page of links that all run on to its end would take a minute otherwise.
 */
function linkReader(html: string): (from: number) => boolean {
  /** The first rel from this place on, or null when it is no proper tag. */
  const known = new Map<number, Rel | null>();
  return (from) => {
    const read: { at: number; rel: Rel }[] = [];
    let at = from;
    while (!known.has(at)) {
      const step = stepAt(html, at);
      if (!step) known.set(at, step);
      else {
        read.push({ at, rel: step.rel });
        at = step.next;
      }
    }
    let first = known.get(at);
    for (const { at, rel } of read.reverse()) {
      // The first one counts.
      if (first !== null) first = rel ?? first;
      known.set(at, first);
    }
    return USEFUL.test(first ?? '');
  };
}

/**
 * A target that is `_blank`, or may be: anything but a plain other name. WebKit connects to where
 * such a link leads as soon as the mouse goes down on it, though no window may open.
 */
const BLANK =
  /(?<=[\t\n\f\r /"'])target(?=[\t\n\f\r ]*=)(?![\t\n\f\r ]*=[\t\n\f\r ]*(?:"(?!_blank)[\w-]*"|'(?!_blank)[\w-]*'|(?!_blank)[\w-]+[\t\n\f\r >]))/gi;

/**
 * A page without `<link rel=preconnect>` and the like, and without pages written inside it. Not
 * every browser holds these back by policy, and they tell a server that the page was seen.
 *
 * It goes by the text alone: any place that could be such a tag is changed, also in a comment or
 * between quotes. To ask a parser what is really one would mean that it reads every page exactly
 * as every browser does. A meta tag may stand wherever a link may, and does nothing with a rel.
 */
export function withoutHints(html: string): string {
  const isUseful = linkReader(html);
  return html
    .replace(LINK, (tag, at: number) => (isUseful(at + tag.length) ? tag : '<meta'))
    .replace(/srcdoc(?=[\t\n\f\r ]*=)/gi, 'data-srcdoc')
    .replace(BLANK, 'data-target');
}

export type PageServer = Listening & {
  /** Where design/ lies on it, with a slash at the end. */
  base: string;
};

/**
 * `isWhole`: for `look`, whose browser is Calque's own and is held by a gate (gate.ts). Elsewhere
 * a page is shown in a frame only: one that is the whole window could send it anywhere.
 */
export async function servePages(
  design: string,
  mayRun: () => Promise<boolean>,
  isWhole = false,
): Promise<PageServer> {
  const secret = randomBytes(24).toString('base64url');
  const bridge = await readFile(BRIDGE, 'utf8');
  const server = await serve(async (req, res, url) => {
    // Its frames are nobody's, so their requests come from "null".
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    const [, given, ...rest] = url.pathname.split('/');
    if (given !== secret) return end(res, 404, 'not found');
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405, 'only to be read');
    if (!isWhole && req.headers['sec-fetch-dest'] === 'document') {
      return end(res, 403, 'This page is shown on the canvas. To see it alone, open its file.');
    }
    const file = await fileAt(design, rest);
    // As a picture a drawing can do nothing. As a page in a frame its links would work.
    if (file.type === SVG && FRAMES.includes(String(req.headers['sec-fetch-dest']))) {
      return end(res, 403, 'A drawing is shown with <img>.');
    }
    const { body, policy } = await dressed(file, server.origin);
    if (policy) res.setHeader('Content-Security-Policy', policy);
    res.writeHead(200, { 'Content-Type': file.type });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  /** A file as it goes out: a page with Calque's script and its policy, a drawing with its own. */
  const dressed = async ({ type, data }: File, origin: string) => {
    if (type === SVG) return { body: data, policy: DRAWING_POLICY };
    if (type !== HTML) return { body: data };
    const nonce = (await mayRun()) ? null : randomBytes(16).toString('base64');
    const body = withBridge(data.toString('utf8'), bridge, nonce);
    return { body, policy: pagePolicy(origin, nonce) };
  };
  return { ...server, base: `${server.origin}/${secret}/` };
}

type File = { type: string; data: Buffer };
/** The file an address means. A folder's address ends with a slash, and means its index.html. */
async function fileAt(design: string, address: string[]): Promise<File> {
  const path = decoded(address);
  const { full, info } = await locate(design, path.endsWith('/') ? `${path}index.html` : path);
  if (!info?.isFile()) throw new Refusal('not found', 404);
  const type = TYPES[extname(full).slice(1).toLowerCase()] ?? 'application/octet-stream';
  return { type, data: await readPlain(full) };
}

function decoded(parts: string[]): string {
  try {
    const names = parts.map(decodeURIComponent);
    if (!names.some((n) => /[/\\]/.test(n))) return names.join('/');
  } catch {
    // Not a path anybody can mean.
  }
  throw new Refusal('bad path');
}
