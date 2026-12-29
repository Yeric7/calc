/** design/comments.json: what the person said about the pages, and what was answered. */
import { join } from 'node:path';
import { infoOf, readPlain, versionOf, withLock, writeOwn } from './files.ts';
import { COMMENTS, ownDir } from './folder.ts';
import { oneLine, Refusal, seen } from './refusal.ts';

export type Reply = { by: string; text: string; at: string };
export type Comment = {
  n: number;
  /** screens/cart, or drawings/logo.svg. */
  on: string;
  /** Where in it, in its own pixels. */
  x: number;
  y: number;
  /** The element there, as its page told it. */
  selector?: string;
  excerpt?: string;
  text: string;
  at: string;
  /** An agent has been given everything the person said here. */
  heard?: boolean;
  done?: boolean;
  replies: Reply[];
};

/** How the person signs. No agent can: see `agentName`. */
export const PERSON = 'person';
const MAX_TEXT = 4000;
const MAX_COMMENTS = 2000;
const MAX_REPLIES = 200;
const MAX_N = 999_999_999;

export const EMPTY = `${JSON.stringify({ calque: 1, comments: [] }, null, 2)}\n`;

/** Words as somebody wrote them: their lines stay, anything that does not show goes. */
const words = (value: unknown): string =>
  typeof value === 'string' ? seen(value.replace(/\r\n?/g, '\n')).trim() : '';
/** Said here and now: refused when it is too long, never cut. */
function notTooLong(text: unknown): void {
  if (words(text).length > MAX_TEXT) {
    throw new Refusal(`too long: ${MAX_TEXT} characters at most`, 413);
  }
}
const place = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.round(v), 0), 100_000) : 0;

/** The file may be edited by hand or come from anywhere: only what is well formed counts. */
function parseReply(v: unknown): Reply | null {
  const r = Object(v) as Record<string, unknown>;
  const text = words(r.text);
  return text ? { by: oneLine(r.by, 40) || 'agent', text, at: oneLine(r.at, 40) } : null;
}
function parseComment(v: unknown): Comment | null {
  const c = Object(v) as Record<string, unknown>;
  const [text, on] = [words(c.text), oneLine(c.on, 400)];
  const isNumber = Number.isInteger(c.n) && Number(c.n) >= 1 && Number(c.n) <= MAX_N;
  if (!isNumber || !text || !on) return null;
  const [selector, excerpt] = [oneLine(c.selector, 200), oneLine(c.excerpt, 100)];
  return {
    n: Number(c.n),
    on,
    x: place(c.x),
    y: place(c.y),
    ...(selector ? { selector } : {}),
    ...(excerpt ? { excerpt } : {}),
    text,
    at: oneLine(c.at, 40),
    ...(c.heard === true ? { heard: true } : {}),
    ...(c.done === true ? { done: true } : {}),
    replies: (Array.isArray(c.replies) ? c.replies : []).map(parseReply).filter((r) => r !== null),
  };
}

/** `odd`: what is in the list and is no comment. It is not shown, and not thrown away either. */
async function load(design: string): Promise<{ all: Comment[]; odd: unknown[]; version: string }> {
  const data = await readPlain(join(design, COMMENTS));
  let list: unknown;
  try {
    list = JSON.parse(data.toString('utf8')).comments;
  } catch {
    // Below.
  }
  // Written over it would be lost: somebody has to look at it.
  if (!Array.isArray(list)) throw new Refusal(`design/${COMMENTS} cannot be read: repair it`, 409);
  const all: Comment[] = [];
  const odd: unknown[] = [];
  for (const v of list) {
    const c = parseComment(v);
    if (c) all.push(c);
    else odd.push(v);
  }
  return { all, odd, version: versionOf(data) };
}

export const readComments = async (design: string): Promise<Comment[]> => (await load(design)).all;

/** Change the list. Several processes may: the canvas, and an agent's own. */
async function change<T>(design: string, edit: (all: Comment[]) => T): Promise<T> {
  const file = join(design, COMMENTS);
  return withLock(await ownDir(design), async () => {
    for (;;) {
      const { all, odd, version } = await load(design);
      const out = edit(all);
      // Somebody else, git for one, may write this file without asking for the lock.
      if ((await load(design)).version !== version) continue;
      const text = `${JSON.stringify({ calque: 1, comments: [...all, ...odd] }, null, 2)}\n`;
      // Who may read it is not Calque's to change.
      await writeOwn(file, text, ((await infoOf(file))?.mode ?? 0o644) & 0o777);
      return out;
    }
  });
}

function numbered(all: Comment[], n: number): Comment {
  const found = all.find((c) => c.n === n);
  if (!found) throw new Refusal(`there is no comment ${n}`, 404);
  return found;
}

/** The number after the highest; when there is none, the first that is free. */
function nextNumber(all: Comment[]): number {
  const taken = new Set(all.map((c) => c.n));
  let n = Math.max(0, ...taken) + 1;
  if (n > MAX_N) for (n = 1; taken.has(n); ) n++;
  return n;
}

/** The person says something about a place on a page or drawing. */
export async function addComment(design: string, said: Record<string, unknown>): Promise<Comment> {
  notTooLong(said.text);
  return change(design, (all) => {
    if (all.length >= MAX_COMMENTS) throw new Refusal('too many comments: delete some first', 409);
    const n = nextNumber(all);
    const { on, x, y, selector, excerpt, text } = said;
    const at = new Date().toISOString();
    const comment = parseComment({ n, on, x, y, selector, excerpt, text, at });
    if (!comment) throw new Refusal('a comment needs its words, and what it is on');
    all.push(comment);
    return comment;
  });
}

/** Say more on a comment, or that it is dealt with. What the person says, an agent has to hear. */
export async function answer(
  design: string,
  n: number,
  by: string,
  { text, done }: { text?: unknown; done?: unknown },
): Promise<Comment> {
  notTooLong(text);
  const reply = parseReply({ by, text, at: new Date().toISOString() });
  const isDone = typeof done === 'boolean' ? done : undefined;
  if (!reply && isDone === undefined) throw new Refusal('say something, or that it is done');
  // The person has something to say about it: it is not dealt with, and an agent has to hear it.
  const isNews = by === PERSON && !isDone;
  return change(design, (all) => {
    const c = numbered(all, n);
    if (reply && c.replies.length >= MAX_REPLIES) throw new Refusal('too many replies', 409);
    if (reply) c.replies.push(reply);
    c.done = isNews ? false : (isDone ?? c.done ?? false);
    if (isNews) c.heard = false;
    return c;
  });
}

export function deleteComment(design: string, n: number): Promise<void> {
  return change(design, (all) => {
    all.splice(all.indexOf(numbered(all, n)), 1);
  });
}

const LOOK_EVERY_MS = 400;
const isNews = (c: Comment) => !c.done && !c.heard;

/**
 * Everything that is open, and which of it no agent was given before. Waits up to `wait` seconds
 * for such news. A caller who has gone meanwhile was not told anything.
 */
export async function feedback(
  design: string,
  wait: number,
  signal?: AbortSignal,
): Promise<{ open: Comment[]; news: Set<number> }> {
  const end = Date.now() + wait * 1000;
  while (Date.now() < end && !(await readComments(design)).some(isNews)) {
    if (signal?.aborted) throw new Refusal('stopped waiting');
    await new Promise((r) => setTimeout(r, LOOK_EVERY_MS));
  }
  if (signal?.aborted) throw new Refusal('stopped waiting');
  const all = await readComments(design);
  if (!all.some(isNews)) return { open: all.filter((c) => !c.done), news: new Set() };
  return change(design, (now) => {
    const news = now.filter(isNews);
    for (const c of news) c.heard = true;
    return { open: now.filter((c) => !c.done), news: new Set(news.map((c) => c.n)) };
  });
}
