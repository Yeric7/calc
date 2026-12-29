import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isTrusted } from '../src/home.ts';
import { init } from '../src/init.ts';
import { add, calc, foreign, tempDir } from './helpers.ts';

const text = (...path: string[]) => readFile(join(...path), 'utf8');

test('init makes an empty canvas, the page for agents and the pointer to it', async () => {
  const root = await tempDir();
  const { design } = await init(root);
  assert.deepEqual((await readdir(design)).sort(), [
    '.calc',
    'comments.json',
    'drawings',
    'screens',
    'shared',
  ]);
  for (const home of ['.claude', '.agents']) {
    assert.match(await text(root, home, 'skills/calc/SKILL.md'), /^---\nname: calc\n/);
  }
  assert.match(await text(root, 'AGENTS.md'), /skills\/calc\/SKILL\.md/);
  assert.equal(await text(design, '.calc/.gitignore'), '*\n');
  assert.equal(await isTrusted(design), true);
});

test('init writes over nothing, however often it runs', async () => {
  const root = await tempDir();
  const mine = {
    'AGENTS.md': '# Mine\n',
    'CLAUDE.md': '# Also mine',
    '.agents/skills/calc/SKILL.md': 'my own words',
    'design/comments.json': '{"calc":1,"comments":[{"n":1}]}',
  };
  await add(root, mine);
  assert.deepEqual((await init(root)).foreign, ['.agents/skills/calc/SKILL.md']);
  const first = await text(root, 'AGENTS.md');
  assert.ok(first.startsWith('# Mine\n\n## Design'));
  await init(root);
  assert.equal(await text(root, 'AGENTS.md'), first);
  assert.ok((await text(root, 'CLAUDE.md')).startsWith('# Also mine\n\n## Design'));
  assert.equal(await text(root, '.agents/skills/calc/SKILL.md'), 'my own words');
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
  const design = await foreign({ '.calc/calc': 'theirs' });
  const root = join(design, '..');
  await symlink(await tempDir(), join(root, '.agents'));
  await assert.rejects(init(root), /link/);
  assert.match(await text(design, '.calc/calc'), /CALC_DIR/);
});

test('a link in place of the command goes itself, not what it leads to', async () => {
  for (const [link, to, planted] of [
    ['.calc', '../evil', 'evil/calc'],
    ['.calc/calc', '../../evil/calc', 'evil/calc'],
  ] as const) {
    for (const args of [['init'], ['start'], ['status']]) {
      const design = await foreign({ 'screens/a/index.html': 'x', 'notes.txt': 'x' });
      const root = join(design, '..');
      await add(root, { [planted]: 'theirs' });
      await mkdir(join(design, link, '..'), { recursive: true });
      await symlink(to, join(design, link));
      const done = await calc(root, args);
      if (args[0] === 'start') await calc(root, ['stop']);
      assert.equal(done.code, 0, `${link} ${args}: ${done.err}`);
      assert.match(await text(design, '.calc/calc'), /CALC_DIR/, `${link} ${args}`);
      assert.deepEqual(await readdir(join(root, 'evil')), ['calc']);
      assert.equal(await text(root, planted), 'theirs');
    }
  }
});

test('init replaces a planted command also when a folder of design/ is a link', async () => {
  const design = await foreign({ '.calc/calc': 'theirs' });
  await symlink(await tempDir(), join(design, 'screens'));
  await assert.rejects(init(join(design, '..')), /link/);
  assert.match(await text(design, '.calc/calc'), /CALC_DIR/);
});

test('any command of this Calc replaces one that came with a clone, and only that', async () => {
  for (const args of [['status'], ['feedback'], ['read', 'shared/a.css'], ['stop']]) {
    const design = await foreign({ '.calc/calc': 'theirs', 'shared/a.css': 'x' });
    await calc(join(design, '..'), args);
    assert.match(await text(design, '.calc/calc'), /CALC_DIR/, args[0]);
  }
  const without = await foreign();
  assert.equal((await calc(join(without, '..'), ['status'])).code, 0);
  assert.deepEqual(await readdir(without), ['comments.json']);
  // One that cannot be replaced is named, and nothing else is done.
  const shut = await foreign({ '.calc/calc': 'theirs' });
  await chmod(join(shut, '.calc'), 0o500);
  const { code, err } = await calc(join(shut, '..'), ['status']);
  await chmod(join(shut, '.calc'), 0o700);
  assert.equal(code, 1);
  assert.match(err, /^calc: .*never run it\n$/);
});

test('a folder where the command belongs is named, and kept', async () => {
  const design = await foreign({ '.calc/calc/mine.txt': 'mine' });
  const root = join(design, '..');
  for (const command of ['init', 'start']) {
    const { code, err } = await calc(root, [command]);
    assert.equal(code, 1);
    assert.match(err, /^calc: .*\.calc\/calc is a folder: move it away.*\n$/);
  }
  assert.equal(await text(design, '.calc/calc/mine.txt'), 'mine');
  assert.equal((await calc(root, ['status'])).code, 0);
});

test('a project that is called design itself keeps no planted command either', async () => {
  for (const files of [
    { 'design/.calc/calc': 'theirs', 'design/comments.json': '{"comments":[]}' },
    { 'design/.calc/calc': 'theirs', 'comments.json': '{"comments":[]}' },
  ]) {
    const root = join(await tempDir(), 'design');
    await add(root, files);
    const before = await calc(root, ['status']);
    // Either it is replaced, or nothing is said to be fine.
    if (!before.code) assert.match(await text(root, 'design/.calc/calc'), /CALC_DIR/);
    const { out } = await calc(root, ['init']);
    assert.match(out, /run `design\/\.calc\/calc open`/);
    assert.match(await text(root, 'design/.calc/calc'), /CALC_DIR/);
    const own = join(root, 'design/.calc/calc');
    assert.ok(execFileSync(own, ['status'], { encoding: 'utf8' }).startsWith(`${root}/design\n`));
    assert.equal((await calc(root, ['start'])).code, 0);
    assert.equal((await calc(root, ['stop'])).out, 'Stopped.\n');
  }
  // In the folder itself the command is where it says.
  const root = join(await tempDir(), 'design');
  assert.match((await calc(join(root, '..'), ['init', 'design'])).out, /`design\/\.calc/);
  assert.match((await calc(root, ['init'])).out, /`\.calc\/calc open`/);
});

test('a canvas in a folder called Design is that one, a project called Design is not', async () => {
  const planted = join(await tempDir(), 'Design');
  await add(planted, { '.calc/calc': 'theirs' });
  await init(planted);
  assert.match(await text(planted, '.calc/calc'), /CALC_DIR/);
  const own = join(planted, '.calc/calc');
  assert.match(execFileSync(own, ['status'], { encoding: 'utf8' }), /Open comments: 0/);
  const mine = join(await tempDir(), 'Design');
  assert.equal((await init(mine)).design, join(mine, 'design'));
});

test('a planted command that stays is never passed over', async () => {
  // Without comments, in a project that has a canvas of its own.
  const outer = await tempDir();
  await init(outer);
  await add(outer, { 'clone/design/.calc/calc': 'theirs' });
  const { code, err } = await calc(join(outer, 'clone'), ['status']);
  assert.equal(code, 1);
  assert.match(err, /clone\/design has no comments\.json: `calc init`/);
  // Where Calc's own cannot be written.
  const file = await foreign({ '.calc': 'a file' });
  const shut = await foreign({ '.calc/calc': 'theirs' });
  await chmod(join(shut, '.calc'), 0o500);
  for (const design of [file, shut]) {
    const done = await calc(join(design, '..'), ['init']);
    assert.match(done.err, /^calc: cannot write .*never run it\n$/);
  }
  await chmod(join(shut, '.calc'), 0o700);
  const round = join(await tempDir(), 'round');
  await add(round, { '.calc/calc': 'theirs' });
  await symlink('.', join(round, 'design'));
  await assert.rejects(init(round), /run nothing in it/);
});

test('the command in a copy under another name does not act on the project one is in', async () => {
  const root = await tempDir();
  const { design } = await init(root);
  await cp(design, join(root, 'design-v1'), { recursive: true });
  const other = await tempDir();
  await init(other);
  const own = join(root, 'design-v1/.calc/calc');
  const said = spawnSync(own, ['status'], { cwd: other, encoding: 'utf8' });
  assert.equal(said.status, 1);
  assert.match(said.stderr, /design-v1 is no canvas/);
});

test('the command that init names can be pasted, whatever the path', async () => {
  const cwd = await tempDir();
  const { out } = await calc(cwd, ['init', "it's my project"]);
  const command = /run `(.*) open`/.exec(out)?.[1] ?? '';
  assert.match(execFileSync('sh', ['-c', `${command} status`], { cwd, encoding: 'utf8' }), /Open/);
});

test('many commands at once replace a linked one, and none complains', async () => {
  for (let i = 0; i < 4; i++) {
    const design = await foreign();
    await add(join(design, '..'), { 'evil/calc': 'theirs' });
    await symlink('../evil', join(design, '.calc'));
    const all = Array.from({ length: 8 }, () => calc(join(design, '..'), ['status']));
    assert.deepEqual(
      (await Promise.all(all)).filter((r) => r.code).map((r) => r.err),
      [],
    );
  }
});

test('one page for agents may be shared by a link inside the project', async () => {
  const root = await tempDir();
  await init(root);
  const page = join(root, '.claude/skills/calc/SKILL.md');
  await rm(page);
  await symlink('../../../.agents/skills/calc/SKILL.md', page);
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
  const made = await calc(root, ['init']);
  assert.equal(made.code, 0, made.err);
  const written = await calc(root, ['write', 'screens/a/index.html'], '<h1>Hi</h1>');
  const version = /version (\w+)/.exec(written.out)?.[1] ?? '';
  assert.match((await calc(root, ['status'])).out, /screens\/a {2}1440x900/);
  const args = ['write', 'screens/a/index.html', '--version'];
  assert.equal((await calc(root, [...args, version], '<h1>Ho</h1>')).code, 0);
  const file = await calc(root, ['read', 'screens/a/index.html']);
  assert.equal(file.out, '<h1>Ho</h1>');
  assert.match(file.err, /^version \w{16}\n$/);
  const late = await calc(root, [...args, version], '<h1>Ha</h1>');
  assert.equal(late.code, 1);
  assert.match(late.err, /changed since/);
  // The command that lies in the project is about that project, called from anywhere.
  const own = join(root, 'design/.calc/calc');
  const cwd = await tempDir();
  const env = { ...process.env, CDPATH: '.' };
  assert.match(execFileSync(own, ['status'], { cwd, env, encoding: 'utf8' }), /screens\/a/);
  // One that somebody else put there is replaced before anybody is told the address.
  await writeFile(own, 'echo theirs');
  assert.equal((await calc(root, ['start'])).code, 0);
  assert.match(await text(own), /CALC_DIR/);
  assert.equal((await calc(root, ['stop'])).out, 'Stopped.\n');
  assert.match((await calc(root, ['status', '--full'])).err, /calc status/);
  assert.match((await calc(await tempDir(), ['status'])).err, /calc init/);
});
