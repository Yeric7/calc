/**
 * One picture of one page, in a process of its own (look.ts starts it): whatever the page does to
 * the browser, or to the one that drives it, ends here. Reads what to do from stdin,
 * writes a PNG to stdout.
 */
import { text } from 'node:stream/consumers';
import { chromium } from 'playwright-core';
import { openGate } from './gate.ts';

export type Shot = { url: string; w: number; h: number; isFull: boolean };

const FONTS = ['fonts.googleapis.com:443', 'fonts.gstatic.com:443'];
const { url, w, h, isFull } = JSON.parse(await text(process.stdin)) as Shot;

const gate = await openGate([new URL(url).host, ...FONTS]);
const browser = await chromium.launch({
  // Loopback as well: Chromium would leave it out.
  proxy: { server: gate, bypass: '<-loopback>' },
  chromiumSandbox: process.env.CALQUE_NO_SANDBOX !== '1',
  args: [
    // No name is looked up but by the gate, and WebRTC sends nothing past it.
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  ],
});
const page = await browser.newPage({ viewport: { width: w, height: h } });
await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
// A page may have broken `document.fonts`: then it is pictured with what is there.
await page.evaluate('document.fonts.ready.then(() => 1)').catch(() => undefined);
await page.waitForTimeout(400);
const png = await page.screenshot({ type: 'png', animations: 'disabled', fullPage: isFull });
await new Promise((done) => process.stdout.write(png, done));
await browser.close();
process.exit(0);
