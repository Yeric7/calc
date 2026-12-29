/** The design folder: where it is, what lies in it, and the only way to a file inside. */
import type { Stats } from 'node:fs';
import { mkdir, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { infoOf, readIfAny, readPlain, swap, versionOf, withLock, writeNew } from './files.ts';
import { oneLine, pathText, Refusal } from './refusal.ts';

export const COMMENTS = 'comments.json';
/** The folders of design/ that pages load from and agents work in. Nothing else is given out. */
const OPEN = ['screens', 'drawings', 'shared'];
/** A name that works in a path, an address and a shell, and is not hidden. */
const NAME = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_ .()@+-]{0,99}$/u;
const MAX_DEPTH = 12;
/** What an agent may write in one go. */
const MAX_WRITE = 10 * 1024 * 1024;

/** Whether something of Calque lies in a folder: then it is a canvas, or passes for one. */
export const isBegun = async (at: string): Promise<boolean> =>
  !!((await infoOf(join(at, COMMENTS))) ?? (await infoOf(join(at, '.calque'))));

/** The canvas in this very folder, null when it is none. */
export async function designAt(at: string): Promise<string | null> {
  // Not every disk tells Design from design.
  if (basename(at).toLowerCase() !== 'design' || !(await isBegun(at))) return null;
  if ((await infoOf(at))?.isSymbolicLink()) {
    throw new Refusal(`${at} is a link: open the folder it leads to, and run nothing in it`);
  }
  // Not to be passed over for one further up: a command may lie in it that is not ours.
  if (!(await infoOf(join(at, COMMENTS)))) {
    throw new Refusal(`${at} has no ${COMMENTS}: \`calque init\` there makes one`, 404);
  }
  return realpath(at);
}

/** The design folder of a project. `isNamed`: of this very one, else also of one further up. */
export async function findDesign(from: string, isNamed = false): Promise<string> {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    // The one inside first: the project itself may be called design.
    const found = (await designAt(join(dir, 'design'))) ?? (await designAt(dir));
    if (found) return found;
    if (isNamed || dirname(dir) === dir) {
      throw new Refusal(
        `no design folder in ${resolve(from)}: \`calque init\` there makes one`,
        404,
      );
    }
  }
}

/** design/.calque, for what is Calque's own and not for git. */
export async function ownDir(design: string, name = ''): Promise<string> {
  let at = design;
  for (const part of ['.calque', name].filter(Boolean)) {
    at = join(at, part);
    if ((await infoOf(at))?.isSymbolicLink()) throw new Refusal(`${at} is a link`);
    await mkdir(at, { recursive: true });
  }
  await writeNew(join(design, '.calque', '.gitignore'), '*\n');
  return at;
}

export type Place = { full: string; path: string; info: Stats | null };

/**
 * The file or folder behind a path in design/. Refused: a way out, a hidden name, a folder that
 * is not open, and a link anywhere on the way.
 */
export async function locate(design: string, path: string): Promise<Place> {
  const parts = path
    .replace(/^\.\//, '')
    .replace(/^design\//, '')
    .split('/');
  if (!parts.every((p) => NAME.test(p) && !p.endsWith('.')) || parts.length > MAX_DEPTH) {
    throw new Refusal('a path inside design/, like screens/cart/index.html');
  }
  if (!OPEN.includes(parts[0] ?? '')) {
    throw new Refusal(`only ${OPEN.map((d) => `${d}/`).join(', ')} are open here`);
  }
  let full = design;
  let info: Stats | null = null;
  for (const [i, part] of parts.entries()) {
    full = join(full, part);
    info = await infoOf(full);
    if (info?.isSymbolicLink()) throw new Refusal(`${parts.slice(0, i + 1).join('/')} is a link`);
    if (i < parts.length - 1 && info && !info.isDirectory()) throw new Refusal('not a folder');
  }
  return { full, path: parts.join('/'), info };
}

export async function readDesignFile(design: string, path: string) {
  const at = await locate(design, path);
  if (!at.info?.isFile()) throw new Refusal(`there is no file ${at.path}`, 404);
  const data = await readPlain(at.full);
  return { path: at.path, version: versionOf(data), data };
}

/** Write a file. `version`: the one that was read; without it, only a new file. */
export async function writeDesignFile(
  design: string,
  path: string,
  data: Uint8Array,
  version?: string,
): Promise<{ path: string; version: string }> {
  if (data.byteLength > MAX_WRITE) throw new Refusal('larger than 10 MB', 413);
  const { full, path: name, info } = await locate(design, path);
  if (!name.includes('/')) throw new Refusal('a file in one of these folders, not the folder');
  if (info && !info.isFile()) throw new Refusal(`${name} is not a file`);
  if (!info && version) throw new Refusal(`${name} is gone: it was moved or deleted`, 409);
  if (info && !version) {
    throw new Refusal(`${name} exists. Read it first, and name the version you read`, 409);
  }
  await mkdir(dirname(full), { recursive: true });
  const done = await withLock(await ownDir(design), () => swap(full, data, version ?? null));
  if (!done) {
    throw new Refusal(
      `${name} was changed since you read it. Read it again; keep what is new`,
      409,
    );
  }
  return { path: name, version: versionOf(data) };
}

export type Size = { w: number; h: number };
/** A page or a drawing on the canvas. */
export type Thing = Size & { path: string; kind: 'page' | 'drawing'; title: string };

const SIZES: Record<string, Size> = {
  phone: { w: 390, h: 844 },
  tablet: { w: 834, h: 1112 },
  desktop: { w: 1440, h: 900 },
};
const SIZE_WORDS = 'phone, tablet, desktop, or like 390x844';

/** A size as it is written: a word, or 390x844. null: neither. */
export function sizeOf(text: unknown): Size | null {
  if (typeof text !== 'string') return null;
  if (Object.hasOwn(SIZES, text)) return SIZES[text] ?? null;
  const [, w = 0, h = 0] = (/^(\d{2,4})x(\d{2,5})$/.exec(text) ?? []).map(Number);
  return w >= 40 && w <= 5000 && h >= 40 && h <= 20_000 ? { w, h } : null;
}

export function sizeAsked(text: string): Size {
  const size = sizeOf(text);
  if (!size) throw new Refusal(`no size "${oneLine(text, 40)}": it is ${SIZE_WORDS}`);
  return size;
}

const byName = new Intl.Collator('en', { numeric: true }).compare;

/** The names in a folder of design/; none when it is missing or behind a link. */
async function entries(design: string, path: string) {
  try {
    const { full, info } = await locate(design, path);
    if (!info?.isDirectory()) return [];
    const all = await readdir(full, { withFileTypes: true });
    return all.filter((e) => NAME.test(e.name)).sort((a, b) => byName(a.name, b.name));
  } catch (err) {
    if (err instanceof Refusal) return [];
    throw err;
  }
}

/** Every page and drawing in the folder. Nothing is registered: a file is there, or it is not. */
export async function listThings(design: string): Promise<Thing[]> {
  const pages: Promise<Thing | null>[] = [];
  for (const e of await entries(design, 'screens')) {
    if (e.isDirectory()) pages.push(pageAt(design, `screens/${e.name}`));
  }
  const drawings = await drawingsIn(design, 'drawings');
  return [...(await Promise.all(pages)), ...drawings].filter((t) => t !== null);
}

async function pageAt(design: string, path: string): Promise<Thing | null> {
  const page = await locate(design, `${path}/index.html`).catch(() => null);
  if (!page?.info?.isFile()) return null;
  let said: Record<string, unknown> = {};
  try {
    const text = await readIfAny(join(design, path, 'screen.json'), 65_536);
    said = Object(JSON.parse(text?.toString('utf8') ?? '{}'));
  } catch {
    // Half written, or not JSON: the page is shown all the same, at the usual size.
  }
  const size = sizeOf(said.size) ?? (SIZES.desktop as Size);
  return { path, kind: 'page', title: oneLine(said.title, 100) || basename(path), ...size };
}

async function drawingsIn(design: string, dir: string, depth = 0): Promise<Thing[]> {
  const out: Thing[] = [];
  for (const e of await entries(design, dir)) {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory() && depth < 4) out.push(...(await drawingsIn(design, path, depth + 1)));
    if (!e.isFile() || !/\.svg$/i.test(e.name)) continue;
    const head = await readPlain(join(design, path)).catch(() => Buffer.alloc(0));
    const title = path.slice('drawings/'.length).replace(/\.svg$/i, '');
    out.push({ path, kind: 'drawing', title, ...svgSize(head.toString('utf8', 0, 65_536)) });
  }
  return out;
}

/** How large a drawing says it is: width and height, else its viewBox. */
export function svgSize(text: string): Size {
  // The first one only: to try each of thousands would take seconds.
  const from = text.slice(Math.max(0, text.search(/<svg(?=[\s/>])/i)));
  const root = /^<svg(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(from)?.[0] ?? '';
  const value = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(root)?.slice(1).join('') ?? '';
  const pixels = (length: string) => Number(/^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(length)?.[1]);
  const [, , vw = Number.NaN, vh = Number.NaN] = value('viewBox')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  let [w, h] = [pixels(value('width')), pixels(value('height'))];
  if (!(w > 0) && !(h > 0)) [w, h] = [vw, vh];
  else if (!(w > 0)) w = (h * vw) / vh;
  else if (!(h > 0)) h = (w * vh) / vw;
  if (!(w > 0 && h > 0 && w <= 20_000 && h <= 20_000)) return { w: 300, h: 300 };
  return { w: Math.round(w), h: Math.round(h) };
}

/** The thing somebody means: screens/cart, cart, drawings/logo.svg, logo. */
export function thingNamed(things: readonly Thing[], name: string): Thing {
  const bare = name.replace(/^\.?\/*(design\/)?/, '').replace(/\/(index\.html)?$/, '');
  const paths = [bare, `screens/${bare}`, `drawings/${bare}`, `drawings/${bare}.svg`];
  const found = things.find((t) => paths.includes(t.path));
  if (found) return found;
  const there = things.map((t) => pathText(t.path)).join(', ') || 'nothing yet';
  throw new Refusal(`no "${oneLine(name, 80)}" on the canvas. There is: ${there}`, 404);
}

/**
 * What a thing's look goes by, in one word: when it changes, it is loaded anew. A page may use
 * any shared file and any drawing.
 */
export async function revOf(design: string, thing: Thing, common: string): Promise<string> {
  const own = await stamp(design, thing.path);
  return versionOf(Buffer.from(thing.kind === 'page' ? own + common : own));
}
export const commonStamp = async (design: string): Promise<string> =>
  (await stamp(design, 'shared')) + (await stamp(design, 'drawings'));

async function stamp(design: string, path: string, depth = 0): Promise<string> {
  const { info } = await locate(design, path).catch(() => ({ info: null }));
  if (!info) return '';
  if (!info.isDirectory()) return `${path} ${info.size} ${info.mtimeMs}\n`;
  if (depth >= MAX_DEPTH) return '';
  const all = await entries(design, path);
  const inside = await Promise.all(all.map((e) => stamp(design, `${path}/${e.name}`, depth + 1)));
  return inside.join('');
}
