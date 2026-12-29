/** The canvas: what is on it, moving about, and the bar. */
import { allowScripts, follow, NoKey, readState, type State } from './api.ts';
import { closeCard, newComment, placeCard, showPins } from './comments.ts';
import { button, byId, make } from './dom.ts';
import { Frame } from './frames.ts';
import {
  fitView,
  nearest,
  type Point,
  placed,
  type Rect,
  readView,
  toCanvas,
  type View,
  wheelZoom,
  zoomAt,
} from './view.ts';

const stage = byId('stage');
const world = byId('world');
const percent = byId('percent');
const frames = new Map<string, Frame>();
let state: State | null = null;
let view: View = { x: 0, y: 0, k: 1 };
/** Where a move that still runs will end. */
let goal: View | null = null;
/** Until the person moves, everything stays in sight. */
let isFollowing = true;
let isCommenting = false;
/** The page the person uses. */
let inside: Frame | null = null;

// ---- moving about

function setView(next: View): void {
  view = next;
  world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  // Names and pins stay as large as they are, at any zoom.
  world.style.setProperty('--k', String(view.k));
  percent.textContent = `${Math.round(view.k * 100)} %`;
  placeCard();
}

let moving = 0;
function halt(): void {
  cancelAnimationFrame(moving);
  goal = null;
}
function goTo(to: View): void {
  halt();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setView(to);
    return;
  }
  goal = to;
  const from = view;
  const begun = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, now - begun) / 200);
    const e = 1 - (1 - t) ** 3;
    const between = (a: number, b: number) => a + (b - a) * e;
    setView({ x: between(from.x, to.x), y: between(from.y, to.y), k: between(from.k, to.k) });
    if (t < 1) moving = requestAnimationFrame(step);
    else goal = null;
  };
  moving = requestAnimationFrame(step);
}

/** The person moves: from now on nothing else does. */
function move(to: View, isSmooth = false): void {
  isFollowing = false;
  halt();
  if (isSmooth) goTo(to);
  else setView(to);
}

const room = () => ({ w: stage.clientWidth, h: stage.clientHeight });
/** Zoom about the middle, or about what is nearest to it: never into an empty place. */
function zoomBy(by: number): void {
  // Quick presses add up: each goes on from where the one before will end.
  const from = goal ?? view;
  const { w, h } = room();
  const rects = [...frames.values()].map((f) => f.rect);
  const { x, y } = nearest(toCanvas(from, { x: w / 2, y: h / 2 }), rects);
  const [px, py] = [x * from.k + from.x, y * from.k + from.y];
  const isSeen = px >= 0 && py >= 0 && px <= w && py <= h;
  const next = zoomAt(from, { x: px, y: py }, from.k * by);
  move(isSeen ? next : { ...next, x: next.x + w / 2 - px, y: next.y + h / 2 - py }, true);
}

function everything(): Rect | null {
  const all = [...frames.values()].map((f) => f.rect);
  if (!all.length) return null;
  const x = Math.min(...all.map((r) => r.x));
  const y = Math.min(...all.map((r) => r.y));
  const right = Math.max(...all.map((r) => r.x + r.w));
  return { x, y, w: right - x, h: Math.max(...all.map((r) => r.y + r.h)) - y };
}
function fitAll(): void {
  const all = everything();
  if (all) goTo(fitView(all, room(), 72));
}

stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const unit = { 1: 16, 2: room().h }[e.deltaMode] ?? 1;
    const by = { x: e.deltaX * unit, y: e.deltaY * unit };
    if (e.ctrlKey || e.metaKey) move(zoomAt(view, pointOf(e), view.k * wheelZoom(by.y)));
    else move({ ...view, x: view.x - by.x, y: view.y - by.y });
  },
  { passive: false },
);

const pointOf = (e: MouseEvent): Point => ({ x: e.clientX, y: e.clientY });
const frameAt = (target: EventTarget | null) =>
  [...frames.values()].find((f) => f.cover === target);

/** Nothing in hand: the keys are the canvas's again. */
const toCanvasKeys = () => (document.activeElement as HTMLElement | null)?.blur();

const CLICK = 4;
let press: {
  id: number;
  from: Point;
  view: View;
  target: EventTarget | null;
  moved: boolean;
} | null = null;

stage.addEventListener('pointerdown', (e) => {
  if (e.button > 1 || (e.target as Element).closest('button')) return;
  leavePage();
  press = { id: e.pointerId, from: pointOf(e), view, target: e.target, moved: false };
  if (e.button === 1) e.preventDefault();
});
stage.addEventListener('pointermove', (e) => {
  if (press?.id !== e.pointerId) return;
  const [dx, dy] = [e.clientX - press.from.x, e.clientY - press.from.y];
  if (!press.moved && Math.hypot(dx, dy) < CLICK) return;
  if (!press.moved) {
    press.moved = true;
    press.view = view;
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('moving');
  }
  move({ ...press.view, x: press.view.x + dx, y: press.view.y + dy });
});
function letGo(e: PointerEvent): void {
  if (press?.id !== e.pointerId) return;
  const { moved, target } = press;
  press = null;
  stage.classList.remove('moving');
  if (moved || e.type === 'pointercancel' || e.button !== 0) return;
  toCanvasKeys();
  const frame = frameAt(target);
  if (isCommenting && frame) void commentOn(frame, pointOf(e));
  else closeCard();
}
stage.addEventListener('pointerup', letGo);
stage.addEventListener('pointercancel', letGo);

// ---- commenting, and using a page

function setCommenting(on: boolean): void {
  isCommenting = on;
  stage.classList.toggle('commenting', on);
  byId('move').setAttribute('aria-pressed', String(!on));
  byId('comment').setAttribute('aria-pressed', String(on));
  if (on) leavePage();
}

async function commentOn(frame: Frame, at: Point): Promise<void> {
  const p = toCanvas(view, at);
  const seen = { x: Math.round(p.x - frame.at.x), y: Math.round(p.y - frame.at.y) };
  const picked = await frame.pick(seen);
  newComment(frame, { x: seen.x + frame.scroll.x, y: seen.y + frame.scroll.y }, picked);
  setCommenting(false);
}

function leavePage(): void {
  inside?.leave();
  inside = null;
  byId('inside').hidden = true;
}
stage.addEventListener('dblclick', (e) => {
  const frame = frameAt(e.target);
  if (frame?.thing.kind !== 'page' || isCommenting) return;
  leavePage();
  inside = frame;
  frame.enter();
  // From far away nobody can read it, or hit a button.
  const near = readView(frame.rect, room(), 72);
  if (near.k > view.k * 1.2) move(near, true);
  byId('inside').hidden = false;
});
addEventListener('message', (e: MessageEvent<object>) => {
  for (const frame of frames.values()) frame.hear(e.source, e.data);
});

function pressName(frame: Frame): void {
  const { w, h } = frame.rect;
  if (!isCommenting) {
    move(readView({ ...frame.at, w, h }, room(), 72), true);
    return;
  }
  // On the page as a whole: also the way without a pointer.
  newComment(frame, { x: 0, y: 0 }, {});
  setCommenting(false);
}

// ---- the bar and the keys

byId('move').addEventListener('click', () => setCommenting(false));
byId('comment').addEventListener('click', () => setCommenting(!isCommenting));
byId('out').addEventListener('click', () => zoomBy(1 / 1.3));
byId('in').addEventListener('click', () => zoomBy(1.3));
byId('fit').addEventListener('click', () => {
  fitAll();
  isFollowing = true;
});
percent.addEventListener('click', () => zoomBy(1 / (goal ?? view).k));

const STEP = 80;
const KEYS: Record<string, () => void> = {
  c: () => setCommenting(!isCommenting),
  v: () => setCommenting(false),
  '+': () => zoomBy(1.3),
  '=': () => zoomBy(1.3),
  '-': () => zoomBy(1 / 1.3),
  '0': () => zoomBy(1 / (goal ?? view).k),
  '1': () => byId('fit').click(),
  ArrowLeft: () => move({ ...view, x: view.x + STEP }),
  ArrowRight: () => move({ ...view, x: view.x - STEP }),
  ArrowUp: () => move({ ...view, y: view.y + STEP }),
  ArrowDown: () => move({ ...view, y: view.y - STEP }),
};
function goBack(): void {
  if (inside) leavePage();
  else if (!byId('card').hidden) closeCard();
  else setCommenting(false);
  toCanvasKeys();
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    goBack();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest('textarea')) return;
  const does = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!does) return;
  e.preventDefault();
  does();
});
addEventListener('resize', () => (isFollowing ? fitAll() : placeCard()));

// ---- what is on it

/** Heights and places, after something has changed. */
function arrange(): void {
  const all = [...frames.values()];
  const places = placed(all.map((f) => ({ ...f.rect, kind: f.thing.kind })));
  all.forEach((frame, i) => {
    frame.place(places[i] ?? { x: 0, y: 0 });
  });
  if (state) showPins(state.comments, frames);
  if (isFollowing) fitAll();
  else placeCard();
}

function show(next: State): void {
  const isFirst = !state;
  state = next;
  document.title = `${next.name}, Calque`;
  const known = new Map(frames);
  frames.clear();
  const fresh: Frame[] = [];
  for (const thing of next.things) {
    let frame = known.get(thing.path);
    known.delete(thing.path);
    if (frame) frame.update(thing, next.pages);
    else {
      frame = begin(thing.path, new Frame(thing, next.pages, arrange));
      fresh.push(frame);
    }
    frames.set(thing.path, frame);
  }
  for (const gone of known.values()) {
    if (gone === inside) leavePage();
    gone.el.remove();
  }
  byId('empty').hidden = frames.size > 0;
  arrange();
  notice('held', next.held && heldNotice());
  const [one] = fresh;
  if (one && !isFirst && !isFollowing) notice('new', newNotice(one, fresh.length));
}

function begin(path: string, frame: Frame): Frame {
  frame.name.addEventListener('click', () => pressName(frame));
  frame.onLeave = () => frame === inside && goBack();
  frame.el.dataset.path = path;
  world.append(frame.el);
  return frame;
}

/** One line at the top, or none. The same kind takes the place of the one before. */
function notice(kind: string, inner: (string | Node)[] | false): void {
  document.querySelector(`#notices [data-kind="${kind}"]`)?.remove();
  if (inner) byId('notices').append(make('div', { 'data-kind': kind }, ...inner));
}
const heldNotice = () => [
  make(
    'p',
    {},
    'This folder did not begin on this machine, so scripts in its pages are off. Run them only if you trust who made them.',
  ),
  button('Run scripts', () => void allowScripts().then(refresh)),
];
const newNotice = (frame: Frame, count: number) => [
  make('p', {}, count > 1 ? `${count} new on the canvas` : `New: ${frame.thing.title}`),
  button('Show', () => {
    notice('new', false);
    move(readView(frame.rect, room(), 72), true);
  }),
  button('Close', () => notice('new', false)),
];

let isAsking = false;
let isStale = false;
/** Ask what there is. When it changes meanwhile, once more. */
async function refresh(): Promise<void> {
  isStale = true;
  if (isAsking) return;
  isAsking = true;
  try {
    while (isStale) {
      isStale = false;
      show(await readState());
    }
    notice('lost', false);
  } finally {
    isAsking = false;
  }
}

const RETRY_MS = 1500;
async function run(): Promise<void> {
  for (;;) {
    try {
      await follow(() => void refresh().catch(say));
    } catch (err) {
      say(err);
      if (err instanceof NoKey) return;
    }
    await new Promise((r) => setTimeout(r, RETRY_MS));
  }
}
function say(err: unknown): void {
  const isGone = err instanceof NoKey || err instanceof TypeError;
  const text = isGone
    ? 'This canvas has stopped. Run `design/.calque/calque open` in the project for a new one.'
    : (err as Error).message;
  notice('lost', [make('p', { role: 'alert' }, text)]);
}

setView(view);
void run();
