/**
 * A real browser for the tests: Chromium, or WebKit with BROWSER=webkit. In the folder of Calque,
 * `npx playwright-core install chromium-headless-shell` brings the first.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, type TestContext } from 'node:test';
import { type Browser, chromium, type Page, webkit } from 'playwright-core';
import { startCanvas } from '../../src/server.ts';

let browser: Browser;
before(async () => {
  browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
});
after(() => browser.close());

/** Somebody else's server: it notes whoever comes, also who only connects. */
export async function outside(t: TestContext) {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(req.url ?? '');
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('hello');
  });
  server.on('connection', () => seen.push('connection'));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

/** What a page alone does in this browser, without Calque. */
export async function alone(html: string): Promise<void> {
  const page = await browser.newPage();
  await page.setContent(html);
  await rest(page, 1000);
  await page.close();
}

export async function open(t: TestContext, design: string): Promise<{ page: Page; url: string }> {
  const canvas = await startCanvas(design);
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  t.after(async () => {
    await page.close();
    await canvas.close();
    assert.deepEqual(errors, []);
  });
  await page.goto(`${canvas.url}/#key=${canvas.token}`);
  return { page, url: canvas.url };
}

export const rest = (page: Page, ms = 500) => page.waitForTimeout(ms);
const cover = (page: Page, path: string) => page.locator(`[data-path="${path}"] .cover`);
export async function boxOf(page: Page, path: string) {
  const box = await cover(page, path).boundingBox();
  assert.ok(box, path);
  return box;
}
/** The words of a page as the canvas shows it. */
export const wordsIn = (page: Page, path: string) =>
  page.frameLocator(`[data-path="${path}"] iframe:not(.coming)`).locator('body');
