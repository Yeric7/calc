/** A page or a drawing as it really is, in a browser of Calque's own that nobody sees. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Size, Thing } from './folder.ts';
import { isTrusted } from './home.ts';
import { servePages } from './pages.ts';
import { oneLine, Refusal } from './refusal.ts';
import type { Shot } from './shoot.ts';

const SHOOT = fileURLToPath(new URL('../dist/shoot.js', import.meta.url));
const SHOT_MS = 45_000;
const MAX_PNG = 40 * 1024 * 1024;
const NO_BROWSER =
  'Calque needs a Chromium for this. In the folder of Calque: npx playwright-core install chromium-headless-shell';
const NO_SANDBOX =
  'Chromium could not start its own sandbox on this system. If you trust the pages in this folder, set CALQUE_NO_SANDBOX=1';

export async function look(
  design: string,
  thing: Thing,
  size: Size,
  isFull: boolean,
  signal?: AbortSignal,
): Promise<Buffer> {
  const pages = await servePages(design, () => isTrusted(design), true);
  try {
    const path = thing.path.split('/').map(encodeURIComponent).join('/');
    const url = `${pages.base}${path}${thing.kind === 'page' ? '/' : ''}`;
    return await shoot({ url, ...size, isFull }, signal);
  } finally {
    await pages.close();
  }
}

function shoot(shot: Shot, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((done, no) => {
    const child = spawn(process.execPath, [SHOOT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its browser holds on to a pipe of its own, and ends when that closes.
      signal: AbortSignal.any([AbortSignal.timeout(SHOT_MS), ...(signal ? [signal] : [])]),
      killSignal: 'SIGKILL',
    });
    // Not as an argument: those can be seen by everybody on this machine.
    child.stdin.on('error', () => undefined).end(JSON.stringify(shot));
    const png: Buffer[] = [];
    let size = 0;
    let said = '';
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > MAX_PNG) child.kill('SIGKILL');
      else png.push(d);
    });
    child.stderr.on('data', (d) => {
      said = `${said}${d}`.slice(-8000);
    });
    child.on('error', (err) => {
      no(err.name === 'AbortError' ? new Refusal('the page took too long', 504) : err);
    });
    child.on('close', (code) => {
      if (code === 0) done(Buffer.concat(png));
      else no(new Refusal(whyNot(said), 502));
    });
  });
}

function whyNot(said: string): string {
  if (/Executable doesn't exist/.test(said)) return NO_BROWSER;
  if (/No usable sandbox|setuid sandbox|sandbox_host_linux/i.test(said)) return NO_SANDBOX;
  return `no picture: ${oneLine(/^.*Error: (.*)$/m.exec(said)?.[1] ?? 'the browser stopped', 300)}`;
}
