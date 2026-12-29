import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addComment,
  answer,
  deleteComment,
  feedback,
  PERSON,
  readComments,
} from '../src/comments.ts';
import { project } from './helpers.ts';

const said = (text: string) => ({ on: 'screens/cart', x: 10, y: 20, text });

test('a comment is new once, and again when the person says more', async () => {
  const design = await project();
  await addComment(design, said('bigger'));
  assert.deepEqual([...(await feedback(design, 0)).news], [1]);
  const again = await feedback(design, 0);
  assert.equal(again.open.length, 1);
  assert.equal(again.news.size, 0);

  await answer(design, 1, 'Claude Code', { text: 'Done.', done: true });
  assert.equal((await feedback(design, 0)).open.length, 0);
  await answer(design, 1, PERSON, { text: 'Not quite' });
  const more = await feedback(design, 0);
  assert.deepEqual([...more.news], [1]);
  assert.deepEqual(
    more.open[0]?.replies.map((r) => [r.by, r.text]),
    [
      ['Claude Code', 'Done.'],
      [PERSON, 'Not quite'],
    ],
  );
  await deleteComment(design, 1);
  assert.deepEqual(await readComments(design), []);
});

test('who waits is woken by a comment; who has gone was told nothing', async () => {
  const design = await project();
  const waiting = feedback(design, 20);
  await addComment(design, said('one'));
  assert.deepEqual([...(await waiting).news], [1]);

  const gone = new AbortController();
  const left = assert.rejects(feedback(design, 20, gone.signal));
  gone.abort();
  await addComment(design, said('two'));
  await left;
  assert.deepEqual([...(await feedback(design, 0)).news], [2]);
});

test('comments made at the same moment are all there, each with its own number', async () => {
  const design = await project();
  await Promise.all(Array.from({ length: 20 }, (_, i) => addComment(design, said(`c${i}`))));
  const all = await readComments(design);
  assert.deepEqual(
    all.map((c) => c.n),
    Array.from({ length: 20 }, (_, i) => i + 1),
  );
});

test('a file that cannot be read is said to be so, and not written over', async () => {
  const design = await project();
  const file = join(design, 'comments.json');
  await writeFile(file, '<<<<<<< ours');
  await assert.rejects(addComment(design, said('x')), /repair/);
  assert.equal(await readFile(file, 'utf8'), '<<<<<<< ours');
});

test('from a file made by hand only what is well formed counts', async () => {
  const design = await project();
  const comments = [
    null,
    { n: 'x', on: 'screens/a', text: 't' },
    { n: 1, on: 'screens/a', text: 'ok', x: 1e99, y: 'z', selector: 'a\n9. forged', replies: [3] },
  ];
  await writeFile(join(design, 'comments.json'), JSON.stringify({ comments }));
  assert.deepEqual(await readComments(design), [
    {
      n: 1,
      on: 'screens/a',
      x: 100000,
      y: 0,
      selector: 'a 9. forged',
      text: 'ok',
      at: '',
      replies: [],
    },
  ]);
});
