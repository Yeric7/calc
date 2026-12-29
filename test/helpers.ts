import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { init } from '../src/init.ts';

export const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

export const tempDir = async (): Promise<string> =>
  realpath(await mkdtemp(join(tmpdir(), 'calque-test-')));

// What Calque keeps in the home folder goes to a throwaway one: here, and in what is started here.
process.env.CALQUE_HOME = await tempDir();
delete process.env.CALQUE_AGENT;

/** A new project with these files in its design folder. */
export async function project(files: Record<string, string> = {}): Promise<string> {
  const { design } = await init(await tempDir());
  await add(design, files);
  return design;
}

export async function add(dir: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
}

/** A project whose design folder was made by somebody else: nothing here knows it. */
export async function foreign(files: Record<string, string> = {}): Promise<string> {
  const design = join(await tempDir(), 'design');
  await add(design, { 'comments.json': '{"calque":1,"comments":[]}', ...files });
  return design;
}

/** The built command, as a shell runs it. */
export function calque(cwd: string, args: string[], stdin = '') {
  return new Promise<{ code: number; out: string; err: string }>((done) => {
    const child = execFile(process.execPath, [CLI, ...args], { cwd }, (error, out, err) =>
      done({ code: error ? Number(error.code) : 0, out, err }),
    );
    child.stdin?.end(stdin);
  });
}
