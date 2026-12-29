/** The canvas of a folder: whether it runs, starting it in the background, and stopping it. */
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withLock } from './files.ts';
import { dropRunning, makeHome, type Running, readRunning, writeRunning } from './home.ts';
import { writeCommand } from './init.ts';
import { Refusal } from './refusal.ts';
import { startCanvas } from './server.ts';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const START_MS = 10_000;
const IDLE_MS = 12 * 60 * 60_000;

const ask = (at: Running, method: string, path: string) =>
  fetch(at.url + path, {
    method,
    headers: { Authorization: `Bearer ${at.token}` },
    signal: AbortSignal.timeout(5000),
  });

/** The key goes behind the #: a browser sends that part to nobody. */
const addressOf = ({ url, token }: Running) => `${url}/#key=${token}`;

async function findRunning(design: string): Promise<Running | null> {
  const at = await readRunning(design);
  if (!at) return null;
  // Its note outlives a canvas that was killed: then nobody answers, or somebody else.
  const isThere = await ask(at, 'GET', '/api/canvas').then(
    (res) => res.ok || res.status === 409,
    () => false,
  );
  return isThere ? at : null;
}

export async function addressIfRunning(design: string): Promise<string | null> {
  const at = await findRunning(design);
  return at && addressOf(at);
}

/** The canvas's address; it is started when it does not run. */
export async function start(design: string): Promise<string> {
  const home = await makeHome(design);
  // A clone brings none along, or somebody else's.
  await writeCommand(design);
  return withLock(home, async () => {
    const now = await findRunning(design);
    if (now) return addressOf(now);
    const logFile = join(home, 'canvas.log');
    const log = openSync(logFile, 'w', 0o600);
    const child = spawn(process.execPath, [CLI, 'serve'], {
      env: { ...process.env, CALQUE_DIR: design },
      detached: true,
      stdio: ['ignore', log, log],
    });
    child.unref();
    for (const end = Date.now() + START_MS; Date.now() < end; ) {
      if (child.exitCode !== null) break;
      const found = await findRunning(design);
      if (found) return addressOf(found);
      await new Promise((r) => setTimeout(r, 80));
    }
    // Nobody would know of it.
    child.kill('SIGKILL');
    const said = (await readFile(logFile, 'utf8')).trim().split('\n').slice(-3).join('\n');
    throw new Refusal(`the canvas did not start. ${said}`, 500);
  });
}

/** False: none was running. */
export async function stop(design: string): Promise<boolean> {
  const at = await findRunning(design);
  if (!at) return false;
  await ask(at, 'POST', '/api/stop');
  return true;
}

/** Be the canvas, until told to stop or until nobody has needed it for half a day. */
export async function runCanvas(design: string): Promise<void> {
  let token = '';
  await new Promise<void>((done, no) => {
    const begin = async () => {
      const canvas = await startCanvas(design, done);
      token = canvas.token;
      await writeRunning(design, canvas);
      setInterval(() => canvas.idleMs() > IDLE_MS && done(), 60_000).unref();
    };
    process.once('SIGTERM', done).once('SIGINT', done);
    begin().catch(no);
  });
  await dropRunning(design, token);
  process.exit(0);
}
