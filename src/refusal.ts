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

/** One line of at most `max` characters: a text from a page must not pass for lines of ours. */
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\s\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .trim()
    .slice(0, max);
}
