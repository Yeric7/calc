import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitOf, fitted, fitView, nearest, placed, toCanvas, zoomAt } from '../src/canvas/view.ts';

test('zooming leaves the point under the cursor where it is', () => {
  const at = { x: 300, y: 200 };
  const before = { x: 40, y: -10, k: 0.5 };
  const after = zoomAt(before, at, 2);
  assert.deepEqual(toCanvas(after, at), toCanvas(before, at));
  assert.equal(zoomAt(before, at, 1e9).k, 16);
});

test('zooming by a key goes to what is there, not between things', () => {
  const all = [
    { x: 0, y: 0, w: 10, h: 10 },
    { x: 100, y: 0, w: 10, h: 10 },
  ];
  assert.deepEqual(nearest({ x: 70, y: 5 }, all), { x: 100, y: 5 });
  assert.deepEqual(nearest({ x: 3, y: 4 }, all), { x: 3, y: 4 });
  assert.deepEqual(nearest({ x: 3, y: 4 }, []), { x: 3, y: 4 });
});

test('fitting shows all of it in the middle, and makes nothing larger', () => {
  const v = fitView({ x: 100, y: 0, w: 2000, h: 500 }, { w: 1100, h: 600 }, 50);
  assert.deepEqual(v, { k: 0.5, x: 0, y: 175 });
  assert.equal(fitView({ x: 0, y: 0, w: 10, h: 10 }, { w: 500, h: 500 }, 0).k, 1);
});

test('drawings stand below the pages, and a long row begins another', () => {
  const page = { kind: 'page', w: 4000, h: 800 };
  const places = placed([page, { ...page, h: 1000 }, page, { kind: 'drawing', w: 10, h: 10 }]);
  assert.deepEqual(
    places.map((p) => p.x),
    [0, 4120, 0, 0],
  );
  assert.deepEqual(
    places.map((p) => p.y),
    [0, 0, 1180, 2160],
  );
});

test('a frame grows to show its page, but not one that grows with its frame', () => {
  // Any page, that is as tall as `tall` says in a frame of a given height.
  const settle = (base: number, tall: (at: number) => number) => {
    let fit = fitOf(base);
    for (let i = 0; i < 20; i++) fit = fitted(fit, tall(fit.height), fit.height);
    return fit.height;
  };
  assert.equal(
    settle(900, (at) => Math.max(at, 2400)),
    2400,
  );
  assert.equal(
    settle(900, (at) => at),
    900,
  );
  // A first part as high as the window, and more below.
  assert.equal(
    settle(900, (at) => at + 1500),
    900,
  );
  assert.equal(
    settle(900, () => 1e9),
    20_000,
  );
  // More came into it later.
  let fit = fitted(fitOf(900), 2000, 900);
  fit = fitted(fit, 2600, 2000);
  assert.equal(fitted(fit, 2600, 900).height, 2600);
});
