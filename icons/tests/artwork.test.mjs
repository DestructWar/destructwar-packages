import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { allIcons, categories } from '../dist/esm/registry.js';
import { catalog } from '../scripts/catalog.mjs';
import { decodePng } from './helpers.mjs';

// Pairs that are meant to differ by one mark. Each was checked by eye at 24 pixels.
const REVIEWED = new Set(['alert-circle info-circle', 'alert-circle clock', 'zoom-in zoom-out', 'repeat repeat-one', 'message message-dots']);

const root = path.resolve(import.meta.dirname, '..');
const images = new Map(allIcons.map((icon) => [icon.name, decodePng(readFileSync(path.join(root, 'assets/png', icon.category, `${icon.name}.png`)))]));

test('every icon has one SVG and one PNG file, and nothing else is shipped', () => {
  for (const type of ['svg', 'png']) {
    const files = categories.flatMap((category) => readdirSync(path.join(root, 'assets', type, category)).map((file) => `${category}/${file}`));
    assert.deepEqual(files.sort(), allIcons.map((icon) => `${icon.category}/${icon.name}.${type}`).sort());
  }
  assert.equal(new Set(allIcons.map((icon) => icon.name)).size, allIcons.length);
});

test('PNG files are 128x128, pure white, transparent, and keep a margin', () => {
  for (const [name, { width, height, pixels }] of images) {
    assert.deepEqual([width, height], [128, 128], name);
    let [visible, minX, minY, maxX, maxY] = [0, 128, 128, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha < 8) continue;
      if (pixels[i] !== 255 || pixels[i + 1] !== 255 || pixels[i + 2] !== 255) assert.fail(`${name} has a pixel that is not white`);
      const x = (i / 4) % 128;
      const y = Math.floor(i / 512);
      [minX, minY, maxX, maxY] = [Math.min(minX, x), Math.min(minY, y), Math.max(maxX, x), Math.max(maxY, y)];
      visible += alpha / 255;
    }
    assert.ok(minX >= 3 && minY >= 2 && maxX <= 124 && maxY <= 124, `${name} touches the edge: ${[minX, minY, maxX, maxY]}`);
    assert.ok(Math.max(maxX - minX, maxY - minY) >= 84, `${name} is too small`);
    assert.ok(visible > 500 && visible < 128 * 128 * 0.5, `${name} has unusual coverage ${Math.round(visible)}`);
  }
});

test('no two icons look the same', () => {
  const small = [...images].map(([name, { pixels }]) => {
    const cells = new Float32Array(32 * 32);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) cells[(y >> 2) * 32 + (x >> 2)] += pixels[(y * 128 + x) * 4 + 3] / 4080;
    return { name, cells };
  });
  const family = new Map(catalog.map((icon) => [icon.name, icon.base ?? icon.name]));
  const close = [];
  for (let i = 0; i < small.length; i++) {
    for (let j = i + 1; j < small.length; j++) {
      let [difference, union] = [0, 0];
      for (let k = 0; k < 1024; k++) { const [a, b] = [small[i].cells[k], small[j].cells[k]]; difference += Math.abs(a - b); union += Math.max(a, b); }
      // State variants share their base on purpose, so only the badge has to differ. Unrelated icons need more distance.
      const related = family.get(small[i].name) === family.get(small[j].name) || REVIEWED.has([small[i].name, small[j].name].sort().join(' '));
      if (difference / union < (related ? 0.05 : 0.1)) close.push([(difference / union).toFixed(3), small[i].name, small[j].name]);
    }
  }
  assert.deepEqual(close.sort(), []);
});
