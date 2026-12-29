/** Reading and writing single files: never through a link, never over somebody else's version. */
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { codeOf, Refusal } from './refusal.ts';

/** The largest file Calque reads. */
const MAX_BYTES = 64 * 1024 * 1024;

/** What is at a path, a link not followed; null when there is nothing. */
export async function infoOf(path: string) {
  try {
    return await lstat(path);
  } catch (err) {
    if (codeOf(err) === 'ENOENT' || codeOf(err) === 'ENOTDIR') return null;
    throw err;
  }
}

/** A plain file's bytes. A link, a pipe or a device is refused, and never waited on. */
export async function readPlain(path: string, max = MAX_BYTES): Promise<Buffer> {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
  const file = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Refusal(`${basename(path)} is not a plain file`);
    if (info.size > max) throw new Refusal(`${basename(path)} is too large`, 413);
    return await file.readFile();
  } finally {
    await file.close();
  }
}

/** The same; null when there is no such file. */
export async function readIfAny(path: string, max?: number): Promise<Buffer | null> {
  try {
    return await readPlain(path, max);
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return null;
    throw err;
  }
}

/** What a file's content is called: the same bytes, the same version. */
export const versionOf = (data: Uint8Array): string =>
  createHash('sha256').update(data).digest('hex').slice(0, 16);

const hidden = (path: string, what: string) =>
  join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.${what}`);

/** Write a file only Calque writes, in one step. Whatever has the name is replaced, not followed. */
export async function writeOwn(path: string, data: string | Uint8Array, mode = 0o644) {
  const fresh = hidden(path, 'new');
  try {
    await writeFile(fresh, data, { flag: 'wx', mode });
    // The mode above is cut by the umask.
    await chmod(fresh, mode);
    await rename(fresh, path);
  } finally {
    await rm(fresh, { force: true });
  }
}

/** A new file; false when something is there already. */
export async function writeNew(path: string, data: string): Promise<boolean> {
  try {
    await writeFile(path, data, { flag: 'wx' });
    return true;
  } catch (err) {
    if (codeOf(err) === 'EEXIST') return false;
    throw err;
  }
}

/**
 * Put `data` at `path` only if what is there is still version `expect` (null: nothing is there).
 * The old file is first taken away in one step and looked at only then: a version that was saved
 * in between is found and put back, not overwritten. False: nothing was changed.
 */
export async function swap(
  path: string,
  data: Uint8Array,
  expect: string | null,
): Promise<boolean> {
  const [fresh, old] = [hidden(path, 'new'), hidden(path, 'old')];
  try {
    const mode = (await infoOf(path))?.mode;
    await writeFile(fresh, data, { flag: 'wx', mode: 0o644 });
    // Who may read it is not Calque's to change.
    if (mode) await chmod(fresh, mode & 0o777);
    if (expect === null) return await giveName(fresh, path);
    if (!(await takeAway(path, old, expect))) return false;
    try {
      return await giveName(fresh, path);
    } finally {
      // It has its name again unless there is a file there, the new one or somebody's newer one.
      await giveName(old, path);
      await rm(old, { force: true });
    }
  } finally {
    await rm(fresh, { force: true });
  }
}

async function takeAway(path: string, old: string, expect: string): Promise<boolean> {
  try {
    await rename(path, old);
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return false;
    throw err;
  }
  let isIt = false;
  try {
    isIt = versionOf(await readPlain(old)) === expect;
  } finally {
    if (!isIt) {
      await giveName(old, path);
      await rm(old, { force: true });
    }
  }
  return isIt;
}

/** Give a finished file its name, unless something has that name. */
async function giveName(from: string, path: string): Promise<boolean> {
  try {
    await link(from, path).catch((err) => {
      if (codeOf(err) !== 'ENOTSUP' && codeOf(err) !== 'EPERM') throw err;
      // A disk without hard links. The copy replaces nothing either.
      return copyFile(from, path, constants.COPYFILE_EXCL);
    });
    return true;
  } catch (err) {
    if (codeOf(err) === 'EEXIST') return false;
    throw err;
  }
}

const LOCK_WAIT_MS = 15_000;
/** Held for milliseconds, or for the seconds a start takes: older than this, its holder is gone. */
const LOCK_STALE_MS = 30_000;

/** Run `work` while no other Calque process does something under the same lock. */
export async function withLock<T>(
  dir: string,
  work: () => Promise<T>,
  wait = LOCK_WAIT_MS,
): Promise<T> {
  const lock = join(dir, 'lock');
  const end = Date.now() + wait;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (err) {
      if (codeOf(err) !== 'EEXIST') throw err;
    }
    // One that cannot be taken away, because something lies in it, is not Calque's.
    if (Date.now() > end) throw new Refusal(`busy: if no Calque runs, remove ${lock}`, 503);
    const info = await infoOf(lock);
    if (info && Date.now() - info.mtimeMs > LOCK_STALE_MS) await rmdir(lock).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 15));
  }
  try {
    return await work();
  } finally {
    await rmdir(lock).catch(() => undefined);
  }
}
