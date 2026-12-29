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

/** What a person would not see but an agent would read: direction marks, tags and the like. */
const UNSEEN = /[\p{Cf}]|[\u{E0100}-\u{E01EF}]/gu;
/** Lines and controls, which stand between words. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
/** These two join letters and emoji. */
const JOINERS = ['\u200C', '\u200D'];

/** A text as a person sees it, its lines kept. */
export const seen = (text: string): string =>
  text
    .replace(UNSEEN, (c) => (JOINERS.includes(c) ? c : ''))
    .replace(BREAKS, (c) => (c === '\n' ? c : ' '));

/** One line of at most `max` characters: a text from a page must not pass for lines of ours. */
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(UNSEEN, '').replace(BREAKS, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Words out of the folder, for an agent: a quote in them does not end the quotes. */
export const quoted = (text: string): string => JSON.stringify(text);
/** A path, in quotes when it could be read as a sentence. */
export const pathText = (path: string): string =>
  /^[\p{L}\p{M}\p{N}_./@+-]+$/u.test(path) ? path : quoted(path);
