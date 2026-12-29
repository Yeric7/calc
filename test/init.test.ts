import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isTrusted } from '../src/home.ts';
import { init } from '../src/init.ts';
import { add, calque, foreign, tempDir } from './helpers.ts';

const text = (...path: string[]) => readFile(join(...path), 'utf8');

test('init makes an empty canvas, the page for agents and the pointer to it', async () => {
  const root = await tempDir();
  const { design } = await init(root);
  assert.deepEqual((await readdir(design)).sort(), [
    '.calque',
    'comments.json',
    'drawings',
    'screens',
    'shared',
  ]);
  for (const home of ['.claude', '.agents']) {
    assert.match(await text(root, home, 'skills/calque/SKILL.md'), /^---\nname: calque\n/);
  }
  assert.match(await text(root, 'AGENTS.md'), /skills\/calque\/SKILL\.md/);
  assert.equal(await text(design, '.calque/.gitignore'), '*\n');
  assert.equal(await isTrusted(design), true);
});

test('init writes over nothing, however often it runs', async () => {
  const root = await tempDir();
  const mine = {
    'AGENTS.md': '# Mine\n',
    'CLAUDE.md': '# Also mine',
    '.agents/skills/calque/SKILL.md': 'my own words',
    'design/comments.json': '{"calque":1,"comments":[{"n":1}]}',
  };
  await add(root, mine);
  assert.deepEqual((await init(root)).foreign, ['.agents/skills/calque/SKILL.md']);
  const first = await text(root, 'AGENTS.md');
  assert.ok(first.startsWith('# Mine\n\n## Design'));
  await init(root);
  assert.equal(await text(root, 'AGENTS.md'), first);
  assert.ok((await text(root, 'CLAUDE.md')).startsWith('# Also mine\n\n## Design'));
  assert.equal(await text(root, '.agents/skills/calque/SKILL.md'), 'my own words');
  assert.equal(await text(root, 'design/comments.json'), mine['design/comments.json']);
});

test('lines are added to a file in any encoding, and to none that is not text', async () => {
  const root = await tempDir();
  const latin = Buffer.from('caf\xe9\n', 'latin1');
  const wide = Buffer.from('caf\xe9', 'utf16le');
  await writeFile(join(root, 'AGENTS.md'), latin);
  await writeFile(join(root, 'CLAUDE.md'), wide);
  await init(root);
  const now = await readFile(join(root, 'AGENTS.md'));
  assert.ok(now.subarray(0, latin.length).equals(latin));
  assert.match(now.toString('latin1'), /^caf\xe9\n\n## Design/);
  assert.ok((await readFile(join(root, 'CLAUDE.md'))).equals(wide));
});

test('init does not vouch for a folder that was there', async () => {
  const design = await foreign({ 'screens/a/index.html': '<script>1</script>' });
  await init(join(design, '..'));
  assert.equal(await isTrusted(design), false);
  // An empty one may be waiting for what git brings.
  const root = await tempDir();
  await mkdir(join(root, 'design'));
  assert.equal(await isTrusted((await init(root)).design), false);
  assert.equal(await isTrusted((await init(join(await tempDir(), 'design'))).design), true);
});

test('a command that came with a clone is gone, whatever else stops init', async () => {
  const design = await foreign({ '.calque/calque': 'theirs' });
  const root = join(design, '..');
  await symlink(await tempDir(), join(root, '.agents'));
  await assert.rejects(init(root), /link/);
  assert.match(await text(design, '.calque/calque'), /CALQUE_DIR/);
});

test('a link in place of the command goes itself, not what it leads to', async () => {
  for (const [link, to, planted] of [
    ['.calque', '../evil', 'evil/calque'],
    ['.calque/calque', '../../evil/calque', 'evil/calque'],
  ] as const) {
    for (const args of [['init'], ['start'], ['status']]) {
      const design = await foreign({ 'screens/a/index.html': 'x', 'notes.txt': 'x' });
      const root = join(design, '..');
      await add(root, { [planted]: 'theirs' });
      await mkdir(join(design, link, '..'), { recursive: true });
      await symlink(to, join(design, link));
      const done = await calque(root, args);
      if (args[0] === 'start') await calque(root, ['stop']);
      assert.equal(done.code, 0, `${link} ${args}: ${done.err}`);
      assert.match(await text(design, '.calque/calque'), /CALQUE_DIR/, `${link} ${args}`);
      assert.deepEqual(await readdir(join(root, 'evil')), ['calque']);
      assert.equal(await text(root, planted), 'theirs');
    }
  }
});

test('init replaces a planted command also when a folder of design/ is a link', async () => {
  const design = await foreign({ '.calque/calque': 'theirs' });
  await symlink(await tempDir(), join(design, 'screens'));
  await assert.rejects(init(join(design, '..')), /link/);
  assert.match(await text(design, '.calque/calque'), /CALQUE_DIR/);
});

test('any command of this Calque replaces one that came with a clone, and only that', async () => {
  for (const args of [['status'], ['feedback'], ['read', 'shared/a.css'], ['stop']]) {
    const design = await foreign({ '.calque/calque': 'theirs', 'shared/a.css': 'x' });
    await calque(join(design, '..'), args);
    assert.match(await text(design, '.calque/calque'), /CALQUE_DIR/, args[0]);
  }
  const without = await foreign();
  assert.equal((await calque(join(without, '..'), ['status'])).code, 0);
  assert.deepEqual(await readdir(without), ['comments.json']);
  // One that cannot be replaced is named, and nothing else is done.
  const shut = await foreign({ '.calque/calque': 'theirs' });
  await chmod(join(shut, '.calque'), 0o500);
  const { code, err } = await calque(join(shut, '..'), ['status']);
  await chmod(join(shut, '.calque'), 0o700);
  assert.equal(code, 1);
  assert.match(err, /^calque: .*never run it\n$/);
});

test('a folder where the command belongs is named, and kept', async () => {
  const design = await foreign({ '.calque/calque/mine.txt': 'mine' });
  const root = join(design, '..');
  for (const command of ['init', 'start']) {
    const { code, err } = await calque(root, [command]);
    assert.equal(code, 1);
    assert.match(err, /^calque: .*\.calque\/calque is a folder: move it away.*\n$/);
  }
  assert.equal(await text(design, '.calque/calque/mine.txt'), 'mine');
  assert.equal((await calque(root, ['status'])).code, 0);
});

test('a project that is called design itself keeps no planted command either', async () => {
  for (const files of [
    { 'design/.calque/calque': 'theirs', 'design/comments.json': '{"comments":[]}' },
    { 'design/.calque/calque': 'theirs', 'comments.json': '{"comments":[]}' },
  ]) {
    const root = join(await tempDir(), 'design');
    await add(root, files);
    const before = await calque(root, ['status']);
    // Either it is replaced, or nothing is said to be fine.
    if (!before.code) assert.match(await text(root, 'design/.calque/calque'), /CALQUE_DIR/);
    const { out } = await calque(root, ['init']);
    assert.match(out, /run `design\/\.calque\/calque open`/);
    assert.match(await text(root, 'design/.calque/calque'), /CALQUE_DIR/);
    const own = join(root, 'design/.calque/calque');
    assert.ok(execFileSync(own, ['status'], { encoding: 'utf8' }).startsWith(`${root}/design\n`));
    assert.equal((await calque(root, ['start'])).code, 0);
    assert.equal((await calque(root, ['stop'])).out, 'Stopped.\n');
  }
  // In the folder itself the command is where it says.
  const root = join(await tempDir(), 'design');
  assert.match((await calque(join(root, '..'), ['init', 'design'])).out, /`design\/\.calque/);
  assert.match((await calque(root, ['init'])).out, /`\.calque\/calque open`/);
});

test('a canvas in a folder called Design is that one, a project called Design is not', async () => {
  const planted = join(await tempDir(), 'Design');
  await add(planted, { '.calque/calque': 'theirs' });
  await init(planted);
  assert.match(await text(planted, '.calque/calque'), /CALQUE_DIR/);
  const own = join(planted, '.calque/calque');
  assert.match(execFileSync(own, ['status'], { encoding: 'utf8' }), /Open comments: 0/);
  const mine = join(await tempDir(), 'Design');
  assert.equal((await init(mine)).design, join(mine, 'design'));
});

test('a planted command that stays is never passed over', async () => {
  // Without comments, in a project that has a canvas of its own.
  const outer = await tempDir();
  await init(outer);
  await add(outer, { 'clone/design/.calque/calque': 'theirs' });
  const { code, err } = await calque(join(outer, 'clone'), ['status']);
  assert.equal(code, 1);
  assert.match(err, /clone\/design has no comments\.json: `calque init`/);
  // Where Calque's own cannot be written.
  const file = await foreign({ '.calque': 'a file' });
  const shut = await foreign({ '.calque/calque': 'theirs' });
  await chmod(join(shut, '.calque'), 0o500);
  for (const design of [file, shut]) {
    const done = await calque(join(design, '..'), ['init']);
    assert.match(done.err, /^calque: cannot write .*never run it\n$/);
  }
  await chmod(join(shut, '.calque'), 0o700);
  const round = join(await tempDir(), 'round');
  await add(round, { '.calque/calque': 'theirs' });
  await symlink('.', join(round, 'design'));
  await assert.rejects(init(round), /run nothing in it/);
});

test('the command in a copy under another name does not act on the project one is in', async () => {
  const root = await tempDir();
  const { design } = await init(root);
  await cp(design, join(root, 'design-v1'), { recursive: true });
  const other = await tempDir();
  await init(other);
  const own = join(root, 'design-v1/.calque/calque');
  const said = spawnSync(own, ['status'], { cwd: other, encoding: 'utf8' });
  assert.equal(said.status, 1);
  assert.match(said.stderr, /design-v1 is no canvas/);
});

test('the command that init names can be pasted, whatever the path', async () => {
  const cwd = await tempDir();
  const { out } = await calque(cwd, ['init', "it's my project"]);
  const command = /run `(.*) open`/.exec(out)?.[1] ?? '';
  assert.match(execFileSync('sh', ['-c', `${command} status`], { cwd, encoding: 'utf8' }), /Open/);
});

test('many commands at once replace a linked one, and none complains', async () => {
  for (let i = 0; i < 4; i++) {
    const design = await foreign();
    await add(join(design, '..'), { 'evil/calque': 'theirs' });
    await symlink('../evil', join(design, '.calque'));
    const all = Array.from({ length: 8 }, () => calque(join(design, '..'), ['status']));
    assert.deepEqual(
      (await Promise.all(all)).filter((r) => r.code).map((r) => r.err),
      [],
    );
  }
});

test('one page for agents may be shared by a link inside the project', async () => {
  const root = await tempDir();
  await init(root);
  const page = join(root, '.claude/skills/calque/SKILL.md');
  await rm(page);
  await symlink('../../../.agents/skills/calque/SKILL.md', page);
  assert.deepEqual((await init(root)).foreign, []);
});

test('init writes through no link that leads out of the project', async () => {
  const away = await tempDir();
  for (const path of ['design', 'design/screens', '.agents', '.claude/skills']) {
    const root = await tempDir();
    await mkdir(join(root, path, '..'), { recursive: true });
    await symlink(away, join(root, path));
    await assert.rejects(init(root), /link/, path);
  }
  const root = await tempDir();
  await symlink(join(away, 'AGENTS.md'), join(root, 'AGENTS.md'));
  await init(root);
  assert.deepEqual(await readdir(away), []);
});

test('the command it leaves in design/ works, and says what is wrong', async () => {
  const root = await tempDir();
  const made = await calque(root, ['init']);
  assert.equal(made.code, 0, made.err);
  const written = await calque(root, ['write', 'screens/a/index.html'], '<h1>Hi</h1>');
  const version = /version (\w+)/.exec(written.out)?.[1] ?? '';
  assert.match((await calque(root, ['status'])).out, /screens\/a {2}1440x900/);
  const args = ['write', 'screens/a/index.html', '--version'];
  assert.equal((await calque(root, [...args, version], '<h1>Ho</h1>')).code, 0);
  const file = await calque(root, ['read', 'screens/a/index.html']);
  assert.equal(file.out, '<h1>Ho</h1>');
  assert.match(file.err, /^version \w{16}\n$/);
  const late = await calque(root, [...args, version], '<h1>Ha</h1>');
  assert.equal(late.code, 1);
  assert.match(late.err, /changed since/);
  // The command that lies in the project is about that project, called from anywhere.
  const own = join(root, 'design/.calque/calque');
  const cwd = await tempDir();
  const env = { ...process.env, CDPATH: '.' };
  assert.match(execFileSync(own, ['status'], { cwd, env, encoding: 'utf8' }), /screens\/a/);
  // One that somebody else put there is replaced before anybody is told the address.
  await writeFile(own, 'echo theirs');
  assert.equal((await calque(root, ['start'])).code, 0);
  assert.match(await text(own), /CALQUE_DIR/);
  assert.equal((await calque(root, ['stop'])).out, 'Stopped.\n');
  assert.match((await calque(root, ['status', '--full'])).err, /calque status/);
  assert.match((await calque(await tempDir(), ['status'])).err, /calque init/);
});
