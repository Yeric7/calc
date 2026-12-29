/** `calque init`: an empty canvas in a project, a page for agents, and a pointer to it. */
import { mkdir, readFile, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMPTY } from './comments.ts';
import { infoOf, readIfAny, readPlain, swap, versionOf, writeNew, writeOwn } from './files.ts';
import { COMMENTS, isBegun, ownDir } from './folder.ts';
import { trust } from './home.ts';
import { codeOf, Refusal } from './refusal.ts';

const SKILL = new URL('../skill/SKILL.md', import.meta.url);
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
/** Where agents look for what a project teaches them: Claude Code, and the others. */
const SKILL_HOMES = ['.claude/skills/calque', '.agents/skills/calque'];
const POINTER = `## Design

\`design/\` is a canvas: pages and drawings put there appear on it. Before you work in it, read \`.agents/skills/calque/SKILL.md\`.
`;

export type Made = {
  design: string;
  made: string[];
  kept: string[];
  /** Pages for agents that were there and say something else than Calque's own. */
  foreign: string[];
};

/** Whatever is there already stays as it is. */
export async function init(folder: string): Promise<Made> {
  const root = resolve(folder);
  // Nothing there yet: whatever comes into it is made here, so its pages may run scripts. An empty
  // folder does not count: it may wait for what git brings.
  const isIt = await isDesign(root);
  const isNew = !(await infoOf(isIt ? root : join(root, 'design')));
  await mkdir(root, { recursive: true });
  const project = await realpath(isIt ? dirname(root) : root);
  const design = join(project, isIt ? basename(root) : 'design');
  const out: Made = { design, made: [], kept: [], foreign: [] };

  await inside(project, design);
  await mkdir(design, { recursive: true });
  // First of all: one that came with a clone must not be there when something below fails.
  await writeCommand(design);
  for (const dir of ['screens', 'drawings', 'shared']) {
    await inside(project, join(design, dir));
    await mkdir(join(design, dir), { recursive: true });
  }
  await put(out, project, join(design, COMMENTS), EMPTY);
  // A shell may be closed off from the home folder: then the canvas asks the person.
  if (isNew) await trust(design).catch(() => undefined);

  const skill = await readFile(SKILL, 'utf8');
  for (const home of SKILL_HOMES) {
    const page = join(project, home, 'SKILL.md');
    await put(out, project, page, skill);
    // Some share one page by a link; `put` has seen that it stays in the project.
    const said = await readPlain(await realpath(page)).catch(() => null);
    if (said?.toString('utf8') !== skill) out.foreign.push(`${home}/SKILL.md`);
  }
  await point(out, project, 'AGENTS.md');
  // Claude Code finds the page by itself. A CLAUDE.md that is there says it as well.
  if (await infoOf(join(project, 'CLAUDE.md'))) await point(out, project, 'CLAUDE.md');
  return out;
}

/** Whether the folder is the canvas itself, and not a project that is called design as well. */
async function isDesign(root: string): Promise<boolean> {
  if (await isBegun(join(root, 'design'))) return false;
  const name = basename(root);
  return name === 'design' || (name.toLowerCase() === 'design' && (await isBegun(root)));
}

/** Refuse a path with a link on the way that leads out of the project, or nowhere. */
async function inside(project: string, path: string): Promise<void> {
  let at = project;
  for (const part of relative(project, path).split(sep)) {
    at = join(at, part);
    if (!(await infoOf(at))?.isSymbolicLink()) continue;
    const real = await realpath(at).catch(() => '');
    if (!real.startsWith(project + sep)) {
      throw new Refusal(
        `${relative(project, at)} is a link that leads out of the project: run nothing in it`,
        409,
      );
    }
  }
}

async function put(out: Made, project: string, path: string, text: string): Promise<void> {
  await inside(project, path);
  await mkdir(dirname(path), { recursive: true });
  const isMade = await writeNew(path, text);
  (isMade ? out.made : out.kept).push(relative(project, path));
}

/** The few lines in the file every agent reads. */
async function point(out: Made, project: string, name: string): Promise<void> {
  const path = join(project, name);
  if ((await infoOf(path))?.isSymbolicLink()) return void out.kept.push(`${name} (a link)`);
  const now = await readIfAny(path);
  if (now?.includes('skills/calque/SKILL.md')) return void out.kept.push(name);
  // UTF-16, for one: lines added to it would be noise.
  if (now?.includes(0)) return void out.kept.push(`${name} (not plain text)`);
  // Added to its bytes: it may be in any encoding.
  const between = now?.length ? (now.at(-1) === 0x0a ? '\n' : '\n\n') : '';
  const next = Buffer.concat([now ?? Buffer.alloc(0), Buffer.from(between + POINTER)]);
  if (!(await swap(path, next, now && versionOf(now)))) {
    throw new Refusal(`${name} was changed just now: run init again`, 409);
  }
  out.made.push(now ? `${name} (a few lines added)` : name);
}

/** `design/.calque/calque`: this very command, for shells that do not have it. Not for git. */
export async function writeCommand(design: string): Promise<void> {
  const own = join(design, '.calque');
  const path = join(own, 'calque');
  if ((await infoOf(own))?.isDirectory() && (await infoOf(path))?.isDirectory()) {
    throw new Refusal(`${path} is a folder: move it away, Calque's own command belongs there`, 409);
  }
  try {
    // The link itself goes, never what it leads to. Another Calque may have done it just now.
    if ((await infoOf(own))?.isSymbolicLink()) await unlink(own).catch(() => undefined);
    await writeOwn(join(await ownDir(design), 'calque'), commandText(), 0o755);
  } catch (err) {
    const why = err instanceof Refusal ? err.message : codeOf(err);
    throw new Refusal(`cannot write ${path} (${why}). If one is there, never run it`, 409);
  }
}

/** A word as a shell takes it, in quotes when it needs them. */
export const shellWord = (word: string): string =>
  /^[\w./@+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

function commandText(): string {
  const command = [process.execPath, CLI].map(shellWord).join(' ');
  // It is about the project it lies in, wherever it is called from.
  const here = 'CALQUE_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd -P)';
  return `#!/bin/sh\n${here} exec ${command} "$@"\n`;
}

/** Put Calque's own command where another one lies, which may have come with a clone. */
export async function replaceForeignCommand(design: string): Promise<void> {
  if (!(await infoOf(join(design, '.calque')))?.isSymbolicLink()) {
    const path = join(design, '.calque', 'calque');
    const info = await infoOf(path);
    // Nothing there that could be run.
    if (!info || info.isDirectory()) return;
    const text = info.isFile() ? await readPlain(path).catch(() => null) : null;
    if (text?.equals(Buffer.from(commandText()))) return;
  }
  await writeCommand(design);
}
