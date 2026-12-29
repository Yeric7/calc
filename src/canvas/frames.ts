/** One page or drawing on the canvas: its frame, its name, and what the page in it says. */
import type { Thing } from './api.ts';
import { make } from './dom.ts';
import { type Fit, fitOf, fitted, type Point, type Rect } from './view.ts';

/** What lies at a point of a page, as the page tells it. */
export type Picked = { selector?: string; excerpt?: string; box?: Rect };
type Message = {
  calque?: unknown;
  tall?: unknown;
  at?: unknown;
  scroll?: unknown;
  escape?: unknown;
  picked?: unknown;
  selector?: unknown;
  excerpt?: unknown;
  box?: unknown;
};

/** A page that is loaded: the one that is seen, or the one that is to take its place. */
type Sheet = { el: HTMLIFrameElement | HTMLImageElement; fit: Fit };

const PICK_MS = 400;
/** After it has loaded, a page says how tall it is; one that never loads is shown all the same. */
const REST_MS = 200;
const PATIENCE_MS = 4000;

const isPoint = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const isBox = (v: unknown): v is [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every(Number.isFinite);

export class Frame {
  readonly el = make('section', { class: 'frame' });
  readonly name = make('button', { class: 'name', type: 'button' });
  /** Lies over the page, so that a press is the canvas's. */
  readonly cover = make('div', { class: 'cover' });
  thing: Thing;
  at: Point = { x: 0, y: 0 };
  /** How far its page is scrolled. */
  scroll: Point = { x: 0, y: 0 };
  onLeave: () => void = () => {};
  private readonly holder = make('div', { class: 'holder' });
  private readonly changed: () => void;
  private sheet: Sheet | null = null;
  private next: Sheet | null = null;
  private pages: string;
  private asked = 0;
  private readonly answers = new Map<number, (found: Picked) => void>();

  /** `changed`: it has another height, or is scrolled. */
  constructor(thing: Thing, pages: string, changed: () => void) {
    this.thing = thing;
    this.pages = pages;
    this.changed = changed;
    this.el.append(this.holder, this.cover, this.name);
    this.label();
    this.load();
  }

  get rect(): Rect {
    return { ...this.at, w: this.thing.w, h: this.sheet?.fit.height ?? this.thing.h };
  }

  update(thing: Thing, pages: string): void {
    const isSame = thing.rev === this.thing.rev && pages === this.pages;
    this.thing = thing;
    this.pages = pages;
    this.label();
    if (!isSame) this.load();
  }

  place(at: Point): void {
    this.at = at;
    this.label();
    const { x, y, w, h } = this.rect;
    this.el.style.transform = `translate(${x}px, ${y}px)`;
    this.el.style.width = `${w}px`;
    this.el.style.height = `${h}px`;
    this.el.style.setProperty('--w', String(w));
  }

  private label(): void {
    const { title, path } = this.thing;
    const { w, h } = this.rect;
    this.name.replaceChildren(title, make('span', {}, `${w} × ${h}`));
    this.name.title = `design/${path}`;
    this.el.setAttribute('aria-label', title);
  }

  /** Load it anew behind the one that is seen, which stays until the new one is there. */
  private load(): void {
    const { path, kind, w, h, title } = this.thing;
    const address = this.pages + path.split('/').map(encodeURIComponent).join('/');
    const el =
      kind === 'page'
        ? make('iframe', { sandbox: 'allow-scripts', title, tabindex: '-1' })
        : make('img', { alt: title, draggable: 'false' });
    el.classList.add('coming');
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    this.next?.el.remove();
    const next: Sheet = { el, fit: fitOf(h) };
    this.next = next;
    const show = () => this.show(next);
    el.addEventListener('load', () => setTimeout(show, kind === 'page' ? REST_MS : 0));
    el.addEventListener('error', show);
    setTimeout(show, PATIENCE_MS);
    el.src = kind === 'page' ? `${address}/` : address;
    this.holder.append(el);
  }

  private show(next: Sheet): void {
    if (this.next !== next) return;
    this.sheet?.el.remove();
    [this.sheet, this.next] = [next, null];
    next.el.classList.remove('coming');
    if (this.scroll.x || this.scroll.y) this.tell({ scrollTo: [this.scroll.x, this.scroll.y] });
    this.changed();
  }

  private tell(message: object): void {
    const el = this.sheet?.el;
    // The page is nobody, so it has no address to name. Nothing here is a secret.
    if (el instanceof HTMLIFrameElement) el.contentWindow?.postMessage(message, '*');
  }

  /** The person uses the page itself. */
  enter(): void {
    this.el.classList.add('inside');
    this.sheet?.el.focus();
  }
  leave(): void {
    this.el.classList.remove('inside');
  }

  /** What lies at a point of the frame. A page that does not answer says nothing. */
  pick({ x, y }: Point): Promise<Picked> {
    if (this.thing.kind !== 'page') return Promise.resolve({});
    const id = ++this.asked;
    return new Promise((done) => {
      const answer = (found: Picked) => {
        this.answers.delete(id);
        done(found);
      };
      this.answers.set(id, answer);
      setTimeout(() => answer({}), PICK_MS);
      this.tell({ pick: [id, x, y] });
    });
  }

  /** A message from a window. A page may say anything: only what has the right form counts. */
  hear(from: MessageEventSource | null, m: Message): void {
    const isFrom = (s: Sheet | null): s is Sheet =>
      s?.el instanceof HTMLIFrameElement && s.el.contentWindow === from;
    const sheet = [this.sheet, this.next].find(isFrom);
    if (!sheet || m?.calque !== 1) return;
    if (typeof m.tall === 'number' && typeof m.at === 'number') this.grow(sheet, m.tall, m.at);
    if (sheet !== this.sheet) return;
    if (isPoint(m.scroll)) {
      this.scroll = { x: m.scroll[0], y: m.scroll[1] };
      this.changed();
    }
    if (m.escape) this.onLeave();
    if (typeof m.picked === 'number') this.answers.get(m.picked)?.(pickedIn(m));
  }

  private grow(sheet: Sheet, tall: number, at: number): void {
    const fit = fitted(sheet.fit, tall, at);
    if (fit === sheet.fit) return;
    sheet.fit = fit;
    sheet.el.style.height = `${fit.height}px`;
    if (sheet === this.sheet) this.changed();
  }
}

function pickedIn({ selector, excerpt, box }: Message): Picked {
  return {
    ...(typeof selector === 'string' ? { selector: selector.slice(0, 200) } : {}),
    ...(typeof excerpt === 'string' ? { excerpt: excerpt.slice(0, 100) } : {}),
    ...(isBox(box) ? { box: { x: box[0], y: box[1], w: box[2], h: box[3] } } : {}),
  };
}
