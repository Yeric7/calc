import assert from 'node:assert/strict';
import { cp, mkdir, rename, symlink } from 'node:fs/promises';
import { request } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isTrusted } from '../src/home.ts';
import { withBridge, withoutHints } from '../src/pages.ts';
import { startCanvas } from '../src/server.ts';
import { add, foreign, project, tempDir } from './helpers.ts';

const PAGE = '<!doctype html><title>Cart</title><script>mine()</script>';

type State = {
  pages: string;
  held: boolean;
  things: { path: string; rev: string }[];
  comments: { replies: { by: string }[] }[];
};

async function open(design: string) {
  const canvas = await startCanvas(design);
  const ask = (path: string, init: RequestInit = {}) =>
    fetch(canvas.url + path, {
      ...init,
      headers: { Authorization: `Bearer ${canvas.token}`, ...init.headers },
    });
  const state = async () => (await (await ask('/api/canvas')).json()) as State;
  return { canvas, ask, state, pages: (await state()).pages };
}

/** fetch does not let one say who one is. */
function get(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((done, no) => {
    request(url, { headers }, (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    })
      .on('error', no)
      .end();
  });
}

test('the canvas answers only its own window, with the token', async (t) => {
  const { canvas, ask } = await open(await project());
  t.after(canvas.close);
  const auth = { authorization: `Bearer ${canvas.token}` };
  const api = `${canvas.url}/api/canvas`;
  assert.equal(await get(api, auth), 200);
  assert.equal(await get(api, {}), 401);
  assert.equal(await get(api, { authorization: 'Bearer wrong' }), 401);
  assert.equal(await get(`${api}?token=${canvas.token}`, {}), 401);
  // A page in a sandbox, a web site, and the page server.
  for (const origin of ['null', 'https://evil.example', 'http://127.0.0.1:1']) {
    assert.equal(await get(api, { ...auth, origin }), 403, origin);
  }
  // A name of somebody else that was made to lead here.
  const { port } = new URL(canvas.url);
  assert.equal(await get(api, { ...auth, host: `evil.example:${port}` }), 403);
  assert.equal(await get(canvas.url, { host: `localhost:${port}` }), 403);

  assert.equal(
    (await ask('/api/comments', { method: 'POST', body: 'x'.repeat(70_000) })).status,
    413,
  );
  assert.equal((await ask('/api/comments', { method: 'POST', body: '{' })).status, 400);
  assert.equal((await ask('/../package.json')).status, 404);
  const index = await (await fetch(canvas.url)).text();
  assert.ok(!index.includes(canvas.token));
});

test('both servers listen on this machine only', async (t) => {
  const { canvas, pages } = await open(await project());
  t.after(canvas.close);
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && !a.internal && a.family === 'IPv4');
  for (const a of addresses) {
    for (const url of [canvas.url, pages]) {
      await assert.rejects(fetch(`http://${a?.address}:${new URL(url).port}/`));
    }
  }
});

test('pages come from an address of their own, under a secret path, and nothing else does', async (t) => {
  const design = await project({
    'screens/cart/index.html': PAGE,
    'drawings/a.svg': '<svg/>',
    'brief.md': 'SECRET',
  });
  const away = await tempDir();
  await add(away, { id_rsa: 'SECRET' });
  await symlink(join(away, 'id_rsa'), join(design, 'screens/cart/key.txt'));
  await symlink(away, join(design, 'shared/away'));
  const { canvas, pages } = await open(design);
  t.after(canvas.close);
  const { origin } = new URL(pages);
  assert.notEqual(origin, canvas.url);

  const page = await fetch(`${pages}screens/cart/`);
  assert.equal(page.status, 200);
  const policy = page.headers.get('content-security-policy') ?? '';
  assert.match(policy, /^sandbox allow-scripts;/);
  assert.ok(!policy.includes(canvas.url));
  assert.ok(!(await page.text()).includes(canvas.token));

  for (const url of [
    `${origin}/screens/cart/`,
    `${origin}/${'x'.repeat(32)}/screens/cart/`,
    `${pages}brief.md`,
    `${pages}comments.json`,
    `${pages}.calque/calque`,
    `${pages}screens/cart/key.txt`,
    `${pages}shared/away/id_rsa`,
    `${pages}screens/..%2Fbrief.md`,
    `${pages}screens/%2e%2e/brief.md`,
    `${pages}screens/cart/%5c..%5cbrief.md`,
    `${pages}%`,
    `${pages}screens`,
  ]) {
    const res = await fetch(url);
    assert.ok(res.status >= 400, `${url} ${res.status}`);
    assert.ok(!(await res.text()).includes('SECRET'), url);
  }
  // A page that is the whole window could send it anywhere.
  const alone = { 'sec-fetch-dest': 'document' };
  assert.equal(await get(`${pages}screens/cart/`, alone), 403);
  // A drawing is a picture, not a page in a frame.
  assert.equal(await get(`${pages}drawings/a.svg`, { 'sec-fetch-dest': 'image' }), 200);
  assert.equal(await get(`${pages}drawings/a.svg`, { 'sec-fetch-dest': 'iframe' }), 403);
  assert.equal((await fetch(`${pages}screens/cart/`, { method: 'POST' })).status, 405);
});

test('in a folder from elsewhere no script runs until the person allows it', async (t) => {
  const design = await foreign({ 'screens/cart/index.html': PAGE });
  const { canvas, ask, state, pages } = await open(design);
  t.after(canvas.close);
  const policy = async () =>
    (await fetch(`${pages}screens/cart/`)).headers.get('content-security-policy') ?? '';
  assert.match(await policy(), /script-src 'nonce-[^']+'/);
  assert.notEqual(await policy(), await policy());
  assert.equal((await state()).held, true);

  await ask('/api/trust', { method: 'POST' });
  assert.ok(!(await policy()).includes('nonce'));
  assert.equal((await state()).held, false);

  // Neither a copy of it nor another folder put in its place is known.
  const copy = join(await tempDir(), 'design');
  await cp(design, copy, { recursive: true });
  assert.equal(await isTrusted(copy), false);
  await rename(design, `${design}-was`);
  await mkdir(design);
  assert.equal(await isTrusted(design), false);
});

test("Calque's own script comes before anything of the page", () => {
  const start = '<!-- a --><!doctype html>';
  assert.equal(withBridge(`${start}<p>`, 'B', null), `${start}<script>B</script><p>`);
  for (const page of ['<!--><script>1</script>--><!doctype html>', '<script>1</script>']) {
    assert.ok(withBridge(page, 'B', 'n').startsWith('<script nonce="n">B</script>'), page);
  }
  const root = withBridge('<template shadowrootmode="closed">', '', null);
  assert.ok(root.includes('shadowrootmode=open'));
  // What this frees of its quotes is cleaned as well.
  const freed = `<p title='shadowrootmode="'><b title="'><link rel=preconnect href=//evil.example>">`;
  assert.ok(!withBridge(freed, '', 'n').includes('<link'));
});

test('a page from elsewhere tells no server that it was opened', () => {
  for (const page of [
    '<link rel=preconnect href=//evil.example>',
    '<link rel="x pre&#99;onnect" href=//evil.example>',
    '<link rel="DNS-PREFETCH" href=//evil.example>',
    '<<link rel=preconnect>link rel=preconnect href=//evil.example>',
    '<iframe srcdoc="<link rel=preconnect href=//evil.example>"></iframe>',
    '<iframe srcdoc=x><link rel=preconnect href=//evil.example></iframe>',
    '<template shadowrootmode=open><link rel=preconnect href=//evil.example></template>',
    '<select><link/rel=preconnect href=//evil.example></select>',
    '<noscript><LINK\nhref=//evil.example rel=preconnect></noscript>',
    '<link rel=preconnect rel=stylesheet href=//evil.example>',
    '<link a=">" rel=\'stylesheet preconnect\' href=//evil.example>',
    `<link a=" rel=stylesheet > ${' '.repeat(3000)}" rel=preconnect href=//evil.example>`,
    '<link rel=preconnect href=//evil.example',
  ]) {
    // Neither as the whole page nor from any place in it, however the rest of it is read.
    const left = withoutHints(page);
    assert.ok(!/<link[^>]*(preconnect|prefetch|&#)/i.test(left), left);
    assert.ok(!/[^-]srcdoc/.test(left), left);
  }
  for (const link of [
    '<a target=_blank href=//evil.example>',
    '<a href=//evil.example TARGET = "_Blank">',
    "<area a='b'target='&#95;blank'>",
    '<base/target=" _blank">',
    '<a target="a\n<">',
    '<a target=_&#98;lank>',
    '<a target=x&amp>',
  ]) {
    assert.match(withoutHints(link), /data-target/, link);
  }
  for (const usual of [
    '<a target="_top" data-target=_blank href="?target=_blank">our target = 5 of them</a>',
    '<p>Our target = 100% by June, target: 3</p><a target="main.frame" href="a?b&c">',
    '<!doctype html><link rel="stylesheet" href="a.css"><p>preconnect</p>',
    "<link href='https://fonts.googleapis.com/css2?family=A&family=B' rel='stylesheet'/>",
    '<link rel=icon href=a.svg><linked>',
    `<link rel="stylesheet" href="data:text/css;base64,${'QUJD'.repeat(2000)}">`,
  ]) {
    assert.equal(withoutHints(usual), usual);
  }
});

test('no page takes long to clean, however it is made', () => {
  const begun = performance.now();
  for (const part of [
    '<link a a a ',
    '<link a="',
    `<link a='"`,
    '<link b=',
    '<link/b=',
    ' a="<link "',
    'a="\' <link b=" ',
    ' target=',
  ]) {
    withoutHints(`<link${part.repeat(80_000)}`);
  }
  // Many links that share one long rel, one with millions of attributes.
  const shared = `<link a=x' b="<link a=x" b='`.repeat(9000);
  withoutHints(`${shared}' rel="${'icon '.repeat(50_000)}x">`);
  withoutHints(`<link${' a'.repeat(20_000_000)}>`);
  assert.ok(performance.now() - begun < 1000, 'a page made to be slow is not');
});

test('a comment made on the canvas is kept, answered and deleted', async (t) => {
  const { canvas, ask, state } = await open(await project());
  t.after(canvas.close);
  const post = (path: string, body: object) =>
    ask(path, { method: 'POST', body: JSON.stringify(body) });
  const made = await post('/api/comments', {
    on: 'screens/cart',
    x: 1,
    y: 2,
    text: 'bigger',
    n: 9,
  });
  assert.equal(((await made.json()) as { n: number }).n, 1);
  await post('/api/comments/1', { text: 'and red', by: 'Claude Code' });
  const { comments } = await state();
  assert.equal(comments[0]?.replies[0]?.by, 'person');
  assert.equal((await post('/api/comments/7', { text: 'x' })).status, 404);
  await ask('/api/comments/1', { method: 'DELETE' });
  assert.deepEqual((await state()).comments, []);
});

test('the canvas hears of a new page, and knows a changed one', async (t) => {
  const design = await project();
  const { canvas, ask, state } = await open(design);
  t.after(canvas.close);
  const reader = (await ask('/api/events')).body?.getReader();
  await reader?.read();
  await add(design, { 'screens/cart/index.html': PAGE });
  await reader?.read();
  const [before] = (await state()).things;
  assert.equal(before?.path, 'screens/cart');
  await add(design, { 'shared/base.css': 'p{}' });
  assert.notEqual((await state()).things[0]?.rev, before?.rev);
  await reader?.cancel();
});
