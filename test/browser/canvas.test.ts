import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { answer, feedback, readComments } from '../../src/comments.ts';
import { add, project } from '../helpers.ts';
import { boxOf, open, rest, wordsIn } from './helpers.ts';

const PAGE = `<!doctype html><title>Cart</title><style>body{margin:0;height:1600px}
h1{margin:0;padding:40px;font-size:60px}</style><h1 id="title">Cart</h1><p>Two things</p>`;

test('from an empty canvas to a comment that is answered', async (t) => {
  const design = await project();
  const { page, url } = await open(t, design);
  await page.getByText('Nothing here yet').waitFor();
  assert.equal(page.url(), `${url}/`, 'the key has left the address bar');

  // An agent writes a page: it is there by itself, as long as it is.
  await add(design, { 'screens/cart/index.html': PAGE });
  await wordsIn(page, 'screens/cart').getByText('Two things').waitFor();
  await rest(page, 800);
  assert.equal(await page.getByText('Nothing here yet').isVisible(), false);
  const all = await boxOf(page, 'screens/cart');
  assert.ok(Math.abs(all.height / all.width - 1600 / 1440) < 0.01, 'the whole page is seen');

  // The zoom keeps the place under the cursor; dragging moves the canvas with the hand.
  const at = { x: all.x + 60, y: all.y + 40 };
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -24);
  await page.keyboard.up('Control');
  await rest(page, 100);
  const near = await boxOf(page, 'screens/cart');
  const by = near.width / all.width;
  assert.ok(by > 1.2, `zoomed by ${by}`);
  assert.ok(Math.abs(near.x + 60 * by - at.x) < 1 && Math.abs(near.y + 40 * by - at.y) < 1);
  await page.mouse.down();
  await page.mouse.move(at.x + 100, at.y + 50, { steps: 4 });
  await page.mouse.up();
  const moved = await boxOf(page, 'screens/cart');
  assert.ok(Math.abs(moved.x - near.x - 100) < 1 && Math.abs(moved.y - near.y - 50) < 1);
  await page.mouse.wheel(0, 30);
  await rest(page, 100);
  assert.ok(Math.abs((await boxOf(page, 'screens/cart')).y - (moved.y - 30)) < 1);

  // A comment on the title.
  await page.keyboard.press('c');
  const k = moved.width / 1440;
  await page.mouse.click(moved.x + 80 * k, moved.y - 30 + 70 * k);
  await page.getByText('“Cart”').waitFor();
  const field = page.getByRole('textbox');
  await field.fill('Say what is in it');
  // The agent writes the page anew meanwhile: the words stay.
  await add(design, { 'screens/cart/index.html': PAGE.replace('Two', 'Three') });
  await wordsIn(page, 'screens/cart').getByText('Three things').waitFor();
  assert.equal(await field.inputValue(), 'Say what is in it');
  await field.press('Enter');
  await page.locator('#card').waitFor({ state: 'hidden' });

  const { open: heard } = await feedback(design, 0);
  assert.equal(heard.length, 1);
  assert.equal(heard[0]?.selector, '#title');
  assert.equal(heard[0]?.excerpt, 'Cart');
  assert.ok(Math.abs((heard[0]?.x ?? 0) - 80) <= 2 && Math.abs((heard[0]?.y ?? 0) - 70) <= 2);

  await page.getByRole('button', { name: /^Comment 1:/ }).click();
  await page.getByText('An agent has read this').waitFor();
  await answer(design, 1, 'Claude Code', { text: 'It says three now <b>', done: true });
  await page.getByText('It says three now <b>').waitFor();
  await page.getByRole('textbox').fill('And their price');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByText('And their price').waitFor();
  assert.ok(!(await readComments(design))[0]?.done);
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Really delete?' }).click();
  await page.locator('.pin').waitFor({ state: 'detached' });
  assert.deepEqual(await readComments(design), []);

  await rm(join(design, 'screens/cart'), { recursive: true });
  await page.getByText('Nothing here yet').waitFor();
});

test('a page can be used and scrolled, and a comment stays where it was made in it', async (t) => {
  const hero = `<!doctype html><style>body{margin:0}div{height:100vh}p{height:900px;margin:0}</style>
    <div>First</div><p id="second"><button onclick="this.textContent='pressed'">press</button></p>`;
  const design = await project({ 'screens/a/index.html': hero });
  const { page } = await open(t, design);
  await wordsIn(page, 'screens/a').getByText('First').waitFor();
  await rest(page, 900);
  // Quick presses add up, and `0` is the real size, also in the middle of a move.
  for (const key of ['-', '-', '0']) await page.keyboard.press(key);
  await rest(page);
  assert.equal(Math.round((await boxOf(page, 'screens/a')).width), 1440);
  // From far away, a double click brings it close as well.
  for (let i = 0; i < 6; i++) await page.keyboard.press('-');
  await rest(page);
  const far = await boxOf(page, 'screens/a');
  await page.mouse.dblclick(far.x + far.width / 2, far.y + far.height / 2);
  await page.getByText('Esc to leave').waitFor();
  await rest(page);
  const box = await boxOf(page, 'screens/a');
  assert.ok(box.width > 900 && far.width < 600, `from ${far.width} to ${box.width}`);
  assert.ok(Math.abs(box.height / box.width - 900 / 1440) < 0.01, 'it keeps its own height');
  const k = box.width / 1440;
  await page.mouse.move(box.x + 200, box.y + 200);
  await page.mouse.wheel(0, 700);
  await rest(page);
  await page.frameLocator('iframe').getByText('press', { exact: true }).click();
  await page.frameLocator('iframe').getByText('pressed').waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('Esc to leave').waitFor({ state: 'hidden' });

  await page.keyboard.press('c');
  await page.mouse.click(box.x + 700 * k, box.y + 800 * k);
  await page.getByRole('textbox').fill('Here');
  await page.keyboard.press('Enter');
  const [made] = (await feedback(design, 5)).open;
  assert.equal(made?.selector, '#second');
  assert.ok((made?.y ?? 0) > 1400, `at ${made?.y}`);
});
