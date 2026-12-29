/**
 * The page server: design/ as web pages, on an address of its own and under a secret path. What
 * it gives out runs in a sandbox, as nobody, and never sees the canvas's token.
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parse } from 'parse5';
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

const BRIDGE = new URL('../dist/canvas/bridge.js', import.meta.url);

/** After the doctype, which must stay first. Only what every parser reads the same may precede it. */
const PAGE_START = /^\uFEFF?(?:\s|<!--(?!-?>)(?:(?!--)[\s\S])*-->)*<!doctype[^>]*>/i;
/** How a page's text says its shadow roots are closed: they stay open, so the bridge sees inside. */
const OPEN_ROOT = /(\bshadowrootmode\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>"']+)/gi;

/** The page with Calque's own script as its very first. */
export function withBridge(html: string, bridge: string, nonce: string | null): string {
  const page = html.replace(OPEN_ROOT, '$1open');
  const at = PAGE_START.exec(page)?.[0].length ?? 0;
  const tag = `<script${nonce ? ` nonce="${nonce}"` : ''}>${bridge}</script>`;
  return page.slice(0, at) + tag + page.slice(at);
}

/** Whether a page would run something of its own. */
export const hasScript = (html: string): boolean =>
  /<script\b|<[^<>]+\son[a-z]+\s*=|javascript:/i.test(html);

type Node = {
  tagName?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: Node[];
  content?: Node;
  sourceCodeLocation?: { startOffset: number; endOffset: number };
};

/**
 * A page without its `<link rel=preconnect>` and `dns-prefetch`, and without pages written inside
 * it. Not every browser holds these back by policy, and they tell a server that the page was seen.
 */
export function withoutHints(html: string): string {
  const cuts: [from: number, to: number][] = [];
  const visit = (node: Node) => {
    const value = (name: string) => node.attrs?.find((a) => a.name === name)?.value;
    const isHint = node.tagName === 'link' && /preconnect|dns-prefetch/i.test(value('rel') ?? '');
    const isPage = node.tagName === 'iframe' && value('srcdoc') !== undefined;
    const at = node.sourceCodeLocation;
    if (at && (isHint || isPage)) cuts.push([at.startOffset, at.endOffset]);
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parse(html, { sourceCodeLocationInfo: true }) as Node);
  cuts.sort(([a], [b]) => b - a);
  // A comment in its place: what stood on both sides must not join into another tag.
  return cuts.reduce((text, [from, to]) => `${text.slice(0, from)}<!---->${text.slice(to)}`, html);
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
    const html = data.toString('utf8');
    const body = withBridge(nonce ? withoutHints(html) : html, bridge, nonce);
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
