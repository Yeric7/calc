/** Something Calque will not or cannot do, in words the person or the agent can act on. */
export class Refusal extends Error {
  /** The HTTP status that fits, where it is answered over HTTP. */
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException)?.code;

/** What a person would not see but an agent would read: controls, direction marks, tags. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[\u{E0100}-\u{E01EF}]/gu;
/** These two join letters and emoji, and the lines of a text stay. */
const KEPT = ['\n', '\u200C', '\u200D'];
export const seen = (text: string): string =>
  text.replace(UNSEEN, (c) => (KEPT.includes(c) ? c : ' '));

/** One line of at most `max` characters: a text from a page must not pass for lines of ours. */
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
