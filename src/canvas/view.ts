/** Where the canvas is looked at from, and how high things are. Plain sums, no browser. */
export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
/** A point p of the canvas is seen at p × k + (x, y). */
export type View = Point & { k: number };

const LEAST = 0.02;
const MOST = 16;

/** Another zoom, with the point under the cursor staying where it is. */
export function zoomAt(v: View, at: Point, k: number): View {
  const next = Math.min(Math.max(k, LEAST), MOST);
  const by = next / v.k;
  return { k: next, x: at.x - (at.x - v.x) * by, y: at.y - (at.y - v.y) * by };
}

/** A wheel's notch is worth about as much as a short pinch, whatever numbers it comes with. */
export const wheelZoom = (delta: number): number =>
  Math.exp(-Math.min(Math.max(delta, -24), 24) * 0.01);

export const toCanvas = (v: View, p: Point): Point => ({
  x: (p.x - v.x) / v.k,
  y: (p.y - v.y) / v.k,
});

/** The whole of `r` in the middle of a window, and never larger than it is. */
export function fitView(r: Rect, room: { w: number; h: number }, margin: number): View {
  const across = (room.w - 2 * margin) / r.w;
  const down = (room.h - 2 * margin) / r.h;
  const k = Math.min(Math.max(Math.min(across, down), LEAST), 1);
  return { k, x: (room.w - r.w * k) / 2 - r.x * k, y: (room.h - r.h * k) / 2 - r.y * k };
}

/** `r` as wide as fits; when it is taller than the window, from its top. */
export function readView(r: Rect, room: { w: number; h: number }, margin: number): View {
  const k = Math.min(Math.max((room.w - 2 * margin) / r.w, LEAST), 1);
  if (r.h * k <= room.h - 2 * margin) return fitView(r, room, margin);
  return { k, x: (room.w - r.w * k) / 2 - r.x * k, y: margin - r.y * k };
}

/** The point of `all` that is nearest to `p`; `p` itself where it lies on one of them. */
export function nearest(p: Point, all: readonly Rect[]): Point {
  const within = (v: number, from: number, size: number) =>
    Math.min(Math.max(v, from), from + size);
  const far = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y);
  const points = all.map((r) => ({ x: within(p.x, r.x, r.w), y: within(p.y, r.y, r.h) }));
  return points.sort((a, b) => far(a) - far(b))[0] ?? p;
}

const GAP = 120;
const ROW = 9000;

/** Pages in rows, in the order they come; drawings in rows below them. */
export function placed(things: readonly { kind: string; w: number; h: number }[]): Point[] {
  const out: Point[] = [];
  let [x, y, tallest] = [0, 0, 0];
  let kind = things[0]?.kind;
  for (const t of things) {
    if (t.kind !== kind || (x && x + t.w > ROW)) {
      [x, y, tallest] = [0, y + tallest + GAP * 1.5, 0];
      kind = t.kind;
    }
    out.push({ x, y });
    x += t.w + GAP;
    tallest = Math.max(tallest, t.h);
  }
  return out;
}

const TALLEST = 20_000;
/** How high a page's frame is: `base` is the height it is made for. */
export type Fit = { base: number; height: number; grown: number; isFixed: boolean };
export const fitOf = (base: number): Fit => ({ base, height: base, grown: 0, isFixed: false });

/**
 * A page says that it is `tall` in a frame `at` high. Its frame grows until the whole page is
 * seen. A page laid out by the height of its window grows with its frame: it keeps the height it
 * is made for, and is scrolled.
 */
export function fitted(fit: Fit, tall: number, at: number): Fit {
  const now = Math.min(Math.ceil(tall), TALLEST);
  // Said before the frame had the height it has now.
  if (fit.isFixed || at !== fit.height || !(now > at)) return fit;
  // Larger than what it was given: either there is more in it now, or it follows its frame. Asked
  // once more at its own height, it tells.
  if (at !== fit.base) return { ...fit, height: fit.base };
  if (now <= fit.grown) return { ...fit, isFixed: true };
  return { ...fit, height: now, grown: now };
}
