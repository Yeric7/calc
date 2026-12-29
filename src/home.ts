/**
 * What Calque keeps about a design folder outside of it, in ~/.config/calque-canvas: whether its pages
 * may run scripts, and where its canvas runs. A folder that came from someone else can hold
 * anything, so nothing in it can vouch for itself or say where a token goes.
 */
import { createHash } from 'node:crypto';
import { mkdir, realpath, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { infoOf, readIfAny, writeOwn } from './files.ts';

/** The place for this very folder: a copy, or another one put at its path, has another. */
export async function homeOf(design: string): Promise<string> {
  const real = await realpath(design);
  const { ino, birthtimeMs } = await stat(real);
  const key = createHash('sha256').update(`${real}\0${ino}\0${birthtimeMs}`).digest('hex');
  const home = process.env.CALQUE_HOME || join(homedir(), '.config', 'calque-canvas');
  return join(home, 'folders', key);
}

export async function makeHome(design: string): Promise<string> {
  const home = await homeOf(design);
  await mkdir(home, { recursive: true, mode: 0o700 });
  return home;
}

/** Whether the folder began on this machine, or the person allowed its scripts. */
export async function isTrusted(design: string): Promise<boolean> {
  return !!(await infoOf(join(await homeOf(design), 'trusted')))?.isFile();
}

export async function trust(design: string): Promise<void> {
  await writeOwn(join(await makeHome(design), 'trusted'), `${design}\n`, 0o600);
}

/** Where a canvas runs, and the key to it. */
export type Running = { url: string; token: string };

export async function readRunning(design: string): Promise<Running | null> {
  const data = await readIfAny(join(await homeOf(design), 'running.json'));
  return data ? (JSON.parse(data.toString('utf8')) as Running) : null;
}

export async function writeRunning(design: string, now: Running): Promise<void> {
  const { url, token } = now;
  const data = JSON.stringify({ url, token });
  await writeOwn(join(await makeHome(design), 'running.json'), data, 0o600);
}

/** It runs no more, unless another one has begun since. */
export async function dropRunning(design: string, token: string): Promise<void> {
  if ((await readRunning(design))?.token !== token) return;
  await rm(join(await homeOf(design), 'running.json'), { force: true });
}
