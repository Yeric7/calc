/** What the app asks its server for. */
export type Thing = {
  path: string;
  kind: 'page' | 'drawing';
  title: string;
  w: number;
  h: number;
  /** Changes with everything it is made of. */
  rev: string;
};
export type Comment = {
  n: number;
  on: string;
  x: number;
  y: number;
  excerpt?: string;
  text: string;
  heard?: boolean;
  done?: boolean;
  replies: { by: string; text: string }[];
};
export type State = {
  name: string;
  /** Where design/ lies on the page server. */
  pages: string;
  things: Thing[];
  comments: Comment[];
  held: boolean;
};

const KEY = 'calque';

/** The key comes behind the #, which no server sees. It leaves the address bar at once. */
function takeKey(): string {
  const given = new URLSearchParams(location.hash.slice(1)).get('key');
  if (given) {
    sessionStorage.setItem(KEY, given);
    history.replaceState(null, '', '/');
  }
  return given ?? sessionStorage.getItem(KEY) ?? '';
}
const key = takeKey();

/** The canvas does not know this window: it was started anew since, or never knew it. */
export class NoKey extends Error {}

async function ask(method: string, path: string, body?: object): Promise<Response> {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401) throw new NoKey();
  if (!res.ok) throw new Error(await res.text());
  return res;
}

export const readState = async (): Promise<State> => (await ask('GET', '/api/canvas')).json();
export const addComment = async (body: object): Promise<Comment> =>
  (await ask('POST', '/api/comments', body)).json();
export const answer = async (n: number, body: { text?: string; done?: boolean }): Promise<void> =>
  void (await ask('POST', `/api/comments/${n}`, body));
export const deleteComment = async (n: number): Promise<void> =>
  void (await ask('DELETE', `/api/comments/${n}`));
export const allowScripts = async (): Promise<void> => void (await ask('POST', '/api/trust', {}));

/** Call `changed` at once and whenever something changes, until the canvas stops. */
export async function follow(changed: () => void): Promise<void> {
  const res = await ask('GET', '/api/events');
  const reader = res.body?.getReader();
  while (reader && !(await reader.read()).done) changed();
}
