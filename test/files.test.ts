import assert from 'node:assert/strict';
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { swap, versionOf, withLock } from '../src/files.ts';
import { findDesign, listThings, readDesignFile, svgSize, writeDesignFile } from '../src/folder.ts';
import { add, project, tempDir } from './helpers.ts';

const bytes = (s: string) => Buffer.from(s);
const text = (path: string) => readFile(path, 'utf8');

test('nothing is read or written outside the open folders', async () => {
  const design = await project({ 'brief.md': 'mine' });
  const ways = [
    '../secret.txt',
    'screens/../../secret.txt',
    'screens/../comments.json',
    '/etc/passwd',
    'screens//x.html',
    'screens/./x.html',
    'screens\\..\\x.html',
    'screens/x\0.html',
    'screens/.hidden',
    '.calque/calque',
    '.git/config',
    'comments.json',
    'brief.md',
    'Screens/x.html',
    'screens',
    '',
  ];
  for (const path of ways) {
    await assert.rejects(writeDesignFile(design, path, bytes('theirs')), path);
    await assert.rejects(readDesignFile(design, path), path);
  }
  assert.equal(await text(join(design, 'brief.md')), 'mine');
});

test('no link is followed, wherever it stands and whatever it leads to', async () => {
  const design = await project();
  const away = await tempDir();
  await writeFile(join(away, 'index.html'), 'SECRET');
  await symlink(away, join(design, 'screens/linked'));
  await mkdir(join(design, 'screens/cart'));
  await symlink(join(away, 'index.html'), join(design, 'screens/cart/index.html'));
  await symlink(join(away, 'new.html'), join(design, 'screens/cart/new.html'));
  await symlink(away, join(design, 'drawings/deep'));
  await add(away, { 'a.svg': '<svg/>' });

  for (const path of ['screens/linked/index.html', 'screens/cart/index.html']) {
    await assert.rejects(readDesignFile(design, path), /link/, path);
    const version = versionOf(bytes('SECRET'));
    await assert.rejects(writeDesignFile(design, path, bytes('x'), version), /link/, path);
  }
  for (const path of ['screens/linked/new.html', 'screens/cart/new.html', 'drawings/deep/b.svg']) {
    await assert.rejects(writeDesignFile(design, path, bytes('x')), /link/, path);
  }
  assert.equal(await text(join(away, 'index.html')), 'SECRET');
  assert.deepEqual((await readdir(away)).sort(), ['a.svg', 'index.html']);
  assert.deepEqual(await listThings(design), []);
});

test('Calque writes nothing of its own through a link either', async () => {
  const design = await project();
  const away = await tempDir();
  await rename(join(design, '.calque'), join(design, 'was'));
  await symlink(away, join(design, '.calque'));
  await assert.rejects(writeDesignFile(design, 'screens/a/index.html', bytes('x')), /link/);
  assert.deepEqual(await readdir(away), []);
});

test('a file is written over only by who has read it as it is', async () => {
  const design = await project();
  const path = 'screens/cart/index.html';
  const first = await writeDesignFile(design, path, bytes('one'));
  await assert.rejects(writeDesignFile(design, path, bytes('two')), /exists/);
  const second = await writeDesignFile(design, path, bytes('two'), first.version);
  // The person saves it.
  await writeFile(join(design, path), 'by hand');
  await assert.rejects(writeDesignFile(design, path, bytes('three'), second.version), /changed/);
  assert.equal(await text(join(design, path)), 'by hand');
  const { version } = await readDesignFile(design, path);
  await writeDesignFile(design, path, bytes('three'), version);
  assert.equal(await text(join(design, path)), 'three');
  assert.deepEqual(await readdir(join(design, 'screens/cart')), ['index.html']);
  await assert.rejects(
    writeDesignFile(design, 'screens/b/index.html', bytes('x'), version),
    /gone/,
  );
});

test('of many who write at once, one wins and the others hear it', async () => {
  const design = await project({ 'shared/a.css': 'start' });
  const { version } = await readDesignFile(design, 'shared/a.css');
  const all = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) =>
      writeDesignFile(design, 'shared/a.css', bytes(`from ${i}`), version),
    ),
  );
  const won = all.flatMap((r, i) => (r.status === 'fulfilled' ? [i] : []));
  assert.equal(won.length, 1);
  assert.equal(await text(join(design, 'shared/a.css')), `from ${won[0]}`);
});

test('a version saved in the middle of a write is never lost', async () => {
  const dir = await tempDir();
  const path = join(dir, 'a.txt');
  for (let i = 0; i < 60; i++) {
    await writeFile(path, 'old');
    await Promise.all([
      swap(path, bytes('agent'), versionOf(bytes('old'))),
      // An editor that saves with a new file and its name.
      writeFile(join(dir, 'fresh'), 'person').then(() => rename(join(dir, 'fresh'), path)),
    ]);
    // Theirs came first and stands, or it replaced the agent's.
    assert.equal(await text(path), 'person');
  }
  assert.deepEqual(await readdir(dir), ['a.txt']);
});

test('a lock left behind is taken away; one with something in it is not waited on for ever', async () => {
  const dir = await tempDir();
  const lock = join(dir, 'lock');
  await mkdir(lock);
  await utimes(lock, 1, 1);
  assert.equal(await withLock(dir, async () => 'done', 500), 'done');
  await add(lock, { x: '' });
  await utimes(lock, 1, 1);
  const { user } = process.cpuUsage();
  await assert.rejects(
    withLock(dir, async () => 'done', 500),
    /remove .*lock/,
  );
  assert.ok(process.cpuUsage().user - user < 300_000, 'it rests between two tries');
});

test('who may read a file stays as it was', async () => {
  const design = await project({ 'shared/a.css': 'x' });
  await chmod(join(design, 'shared/a.css'), 0o600);
  const { version } = await readDesignFile(design, 'shared/a.css');
  await writeDesignFile(design, 'shared/a.css', bytes('y'), version);
  assert.equal((await stat(join(design, 'shared/a.css'))).mode & 0o777, 0o600);
});

test('pages and drawings are found by their files, with their size', async () => {
  const design = await project({
    'screens/10-end/index.html': 'x',
    'screens/2-cart/index.html': 'x',
    'screens/2-cart/screen.json': '{"title":"The\\ncart","size":"phone"}',
    'screens/3-odd/index.html': 'x',
    'screens/3-odd/screen.json': '{"size":',
    'screens/4-empty/notes.txt': 'x',
    'drawings/sub/logo.svg': '<?xml version="1.0"?><svg viewBox="0 0 48 24"></svg>',
    'drawings/photo.png': 'x',
    'screens/e\u0301cran/index.html': 'x',
    'screens/\u0939\u093f\u0928\u094d\u0926\u0940/index.html': 'x',
  });
  assert.deepEqual(
    (await listThings(design)).map((t) => [t.path, t.title, t.w, t.h]),
    [
      ['screens/2-cart', 'The cart', 390, 844],
      ['screens/3-odd', '3-odd', 1440, 900],
      ['screens/10-end', '10-end', 1440, 900],
      ['screens/e\u0301cran', 'e\u0301cran', 1440, 900],
      [
        'screens/\u0939\u093f\u0928\u094d\u0926\u0940',
        '\u0939\u093f\u0928\u094d\u0926\u0940',
        1440,
        900,
      ],
      ['drawings/sub/logo.svg', 'sub/logo', 48, 24],
    ],
  );
  assert.deepEqual(svgSize('<svg width="100" viewBox="0 0 50 25">'), { w: 100, h: 50 });
  assert.deepEqual(svgSize('<svg width="100%" height="1e9">'), { w: 300, h: 300 });
  const begun = performance.now();
  svgSize('<svg '.repeat(13_000));
  assert.ok(performance.now() - begun < 100, 'one made to be slow is not');
});

test('the design folder is found from inside the project, never behind a link', async () => {
  const design = await project({ 'screens/a/index.html': 'x' });
  assert.equal(await findDesign(join(design, 'screens/a')), design);
  const other = await tempDir();
  await assert.rejects(findDesign(other, true), /calque init/);
  await symlink(design, join(other, 'design'));
  await assert.rejects(findDesign(other), /link/);
});
