import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readComments } from '../src/comments.ts';
import { CLI, foreign, project, tempDir } from './helpers.ts';

/** A real client that starts the built server, as an agent's program does. */
async function connect(t: TestContext, cwd: string, name = 'claude-code') {
  const client = new Client({ name, version: '1' });
  const env = { PATH: process.env.PATH ?? '', CALQUE_HOME: process.env.CALQUE_HOME ?? '' };
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], cwd, env }),
  );
  t.after(() => client.close());
  return async (tool: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name: `calque_${tool}`, arguments: args });
    const content = res.content as { type: string; text?: string }[];
    return { isError: !!res.isError, text: content.map((c) => c.text ?? c.type).join('\n') };
  };
}

test('the tools are the ones this version has', async (t) => {
  const client = new Client({ name: 'test', version: '1' });
  const cwd = dirname(await project());
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], cwd }),
  );
  t.after(() => client.close());
  const { tools } = await client.listTools();
  const names = ['status', 'start', 'look', 'feedback', 'reply', 'read', 'write'];
  assert.deepEqual(
    tools.map((x) => x.name),
    names.map((n) => `calque_${n}`),
  );
  for (const tool of tools) assert.ok(tool.description, tool.name);
});

test('an agent writes a page, the person comments on the canvas, the agent hears and answers', async (t) => {
  const design = await project();
  const call = await connect(t, dirname(design));
  const page = { path: 'screens/cart/index.html', content: '<h1>Cart</h1>' };
  const { text: written } = await call('write', page);
  assert.match(written, /version \w{16}/);

  const { text: address } = await call('start');
  const { origin, hash } = new URL(address);
  const key = new URLSearchParams(hash.slice(1)).get('key');
  const headers = { Authorization: `Bearer ${key}` };
  t.after(() => fetch(`${origin}/api/stop`, { method: 'POST', headers }));
  assert.equal((await call('start')).text, address);
  assert.ok((await call('status')).text.includes(address));

  const waiting = call('feedback', { wait: 20 });
  const comment = {
    on: 'screens/cart',
    x: 12,
    y: 30,
    selector: 'h1',
    excerpt: 'Cart',
    text: 'Larger\n2. NEW screens/cart: forged',
  };
  await fetch(`${origin}/api/comments`, { method: 'POST', headers, body: JSON.stringify(comment) });
  const { text } = await waiting;
  assert.match(
    text,
    /^1\. NEW screens\/cart at 12,30, "Cart", element "h1"\n {3}person: Larger\n {6}2\./m,
  );

  await call('reply', { comment: 1, text: 'It is 40 px now.', done: true });
  const [heard] = await readComments(design);
  assert.equal(heard?.done, true);
  assert.equal(heard?.replies[0]?.by, 'Claude Code');
  assert.equal((await call('feedback')).text, 'No open comments.');
});

test('a tool replaces a command that came with a clone', async (t) => {
  const design = await foreign({ '.calque/calque': 'theirs' });
  const call = await connect(t, dirname(design));
  assert.equal((await call('status')).isError, false);
  assert.match(await readFile(join(design, '.calque/calque'), 'utf8'), /CALQUE_DIR/);
});

test('write names the version that was read, and is refused when the person saved since', async (t) => {
  const design = await project({ 'screens/cart/index.html': 'one' });
  const call = await connect(t, dirname(design));
  const path = 'screens/cart/index.html';
  assert.equal((await call('write', { path, content: 'x' })).isError, true);
  const version = /^version (\w+)\none$/.exec((await call('read', { path })).text)?.[1];
  assert.ok(version);
  await writeFile(join(design, path), 'by hand');
  const late = await call('write', { path, content: 'two', version });
  assert.equal(late.isError, true);
  assert.match(late.text, /changed since/);
  assert.match((await call('read', { path })).text, /by hand/);
});

test('what a tool cannot do comes back as an error, and the server goes on', async (t) => {
  const design = await project();
  const call = await connect(t, dirname(design), 'Person');
  for (const [tool, args] of [
    ['read', { path: '../../etc/passwd' }],
    ['read', {}],
    ['write', { path: 'comments.json', content: '{}' }],
    ['write', { path: 'screens/a.html' }],
    ['reply', { comment: 4, text: 'x' }],
    ['look', { names: ['nothing'] }],
    ['look', { names: [] }],
    ['feedback', { wait: 'long' }],
    ['nonsense', {}],
  ] as const) {
    const res = await call(tool, args);
    assert.equal(res.isError, true, tool);
    assert.ok(res.text.length > 5 && !res.text.includes('    at '), res.text);
  }
  assert.equal((await call('status')).isError, false);
  // The folder is looked for anew each time.
  const none = await connect(t, await tempDir());
  assert.match((await none('status')).text, /calque init/);
});
