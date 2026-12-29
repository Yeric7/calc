/** Comments on the canvas: their pins, and the card one is written and read in. */
import { addComment, answer, type Comment, deleteComment } from './api.ts';
import { button, byId, make } from './dom.ts';
import type { Frame, Picked } from './frames.ts';
import type { Point, Rect } from './view.ts';

const card = byId('card');

/** What the card is about: a comment that is there, or a new one that has only its place. */
type About = { frame: Frame; pin: HTMLElement } & ({ n: number } | { at: Point; picked: Picked });
let about: About | null = null;
/** Words that were not sent when the card was closed. They are there in the next one. */
let unsent = '';

const isOpen = (n: number) => !!about && 'n' in about && about.n === n;

/** Put a pin on every comment whose page is there. */
export function showPins(comments: readonly Comment[], frames: ReadonlyMap<string, Frame>): void {
  for (const old of document.querySelectorAll('.pin:not(.new)')) old.remove();
  for (const c of comments) {
    const frame = frames.get(c.on);
    if (!frame) continue;
    const pin = button(c.done ? '✓' : String(c.n), () => openComment(c, frame, pin), 'pin');
    pin.classList.toggle('done', !!c.done);
    pin.classList.toggle('answered', c.replies.length > 0 && c.replies.at(-1)?.by !== 'person');
    pin.setAttribute('aria-label', `Comment ${c.n}${c.done ? ', done' : ''}: ${c.text}`);
    pin.dataset.n = String(c.n);
    pinAt(pin, frame, c);
    frame.el.append(pin);
    if (isOpen(c.n) && about) {
      about.pin = pin;
      about.frame = frame;
      card.querySelector('.thread')?.replaceWith(threadOf(c));
    }
  }
  if (about && 'n' in about && !about.pin.isConnected) closeCard();
}

function pinAt(pin: HTMLElement, frame: Frame, at: Point): void {
  const [x, y] = [at.x - frame.scroll.x, at.y - frame.scroll.y];
  const { w, h } = frame.rect;
  pin.style.left = `${x}px`;
  pin.style.top = `${y}px`;
  // Scrolled out of its frame, or left over from when the page was larger.
  pin.hidden = x < 0 || y < 0 || x > w || y > h;
}

function threadOf(c: Comment): HTMLElement {
  const said = (by: string, text: string) => {
    const isPerson = by === 'person';
    const who = make('b', { class: isPerson ? 'you' : 'agent' }, isPerson ? 'You' : by);
    return make('li', {}, who, make('p', {}, text));
  };
  const state = c.done ? 'Done' : c.heard ? 'An agent has read this' : 'No agent has read this yet';
  const thread = make('div', { class: 'thread' });
  thread.append(
    make('ol', {}, said('person', c.text), ...c.replies.map((r) => said(r.by, r.text))),
    make('p', { class: 'state', role: 'status' }, state),
  );
  return thread;
}

/** Open the card with a field in it. `send` gets the words; the card says so when it fails. */
function openCard(now: About, label: string, before: Node[], more: Node[], sendText: string) {
  closeCard();
  about = now;
  now.pin.classList.add('open');
  const field = make('textarea', { rows: '2', placeholder: label, 'aria-label': label });
  const error = make('p', { class: 'error', role: 'alert' });
  const act = async (work: () => Promise<unknown>) => {
    error.textContent = '';
    try {
      await work();
      return true;
    } catch (err) {
      error.textContent = `Not sent: ${(err as Error).message || 'the canvas has stopped'}`;
      return false;
    }
  };
  const send = button(sendText, () => {}, 'main');
  card.replaceChildren(...before, field, error, make('div', { class: 'row' }, ...more, send));
  card.hidden = false;
  field.focus({ preventScroll: true });
  placeCard();
  return { field, act, send };
}

/** Enter sends, with ⇧ it is a new line. */
function sends(field: HTMLTextAreaElement, send: HTMLButtonElement, go: () => Promise<void>): void {
  const run = async () => {
    if (!field.value.trim() || send.disabled) return;
    send.disabled = true;
    await go().finally(() => {
      send.disabled = false;
    });
  };
  send.addEventListener('click', () => void run());
  field.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    void run();
  });
}

function openComment(c: Comment, frame: Frame, pin: HTMLElement): void {
  if (isOpen(c.n)) {
    closeCard();
    return;
  }
  const mark = button(c.done ? 'Open again' : 'Mark done', () => {
    void act(() => answer(c.n, { done: !c.done })).then((isDone) => isDone && closeCard());
  });
  const remove = button('Delete', () => {
    if (remove.textContent === 'Delete') remove.textContent = 'Really delete?';
    else void act(() => deleteComment(c.n)).then((isDone) => isDone && closeCard());
  });
  const more = [mark, remove];
  const { field, act, send } = openCard(
    { n: c.n, frame, pin },
    'Reply',
    [threadOf(c)],
    more,
    'Send',
  );
  sends(field, send, async () => {
    if (await act(() => answer(c.n, { text: field.value }))) field.value = '';
  });
}

/** Begin a comment at a point of a page. It exists once it is sent. */
export function newComment(frame: Frame, at: Point, picked: Picked): void {
  closeCard();
  const pin = make('span', { class: 'pin new' }, '+');
  pinAt(pin, frame, at);
  frame.el.append(pin);
  if (picked.box) frame.el.append(outline(picked.box));
  const on = picked.excerpt ? `“${picked.excerpt.replace(/\s+/g, ' ')}”` : frame.thing.title;
  const { field, act, send } = openCard(
    { frame, pin, at, picked },
    'What should change here?',
    [make('p', { class: 'on' }, on)],
    [button('Cancel', closeCard)],
    'Comment',
  );
  field.value = unsent;
  sends(field, send, async () => {
    const { selector, excerpt } = picked;
    const body = { on: frame.thing.path, ...at, selector, excerpt, text: field.value };
    if (!(await act(() => addComment(body)))) return;
    field.value = '';
    closeCard();
  });
}

function outline({ x, y, w, h }: Rect): HTMLElement {
  const el = make('div', { class: 'outline' });
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  return el;
}

export function closeCard(): void {
  if (!about) return;
  if (!('n' in about)) unsent = card.querySelector('textarea')?.value ?? '';
  about.pin.classList.remove('open');
  for (const el of document.querySelectorAll('.pin.new, .outline')) el.remove();
  about = null;
  card.hidden = true;
}

const NEAR = 16;
/** Beside its pin, and always all of it in the window. */
export function placeCard(): void {
  if (!about) return;
  const pin = about.pin.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = card;
  const isRight = pin.right + NEAR + w < innerWidth - NEAR;
  const x = isRight ? pin.right + NEAR : pin.left - NEAR - w;
  const within = (v: number, most: number) => Math.max(NEAR, Math.min(v, most - NEAR));
  card.style.left = `${within(x, innerWidth - w)}px`;
  card.style.top = `${within(pin.top, innerHeight - h)}px`;
}
