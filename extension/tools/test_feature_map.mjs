import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const map = new URL('../../docs/feature-map.md', import.meta.url);
const markdown = await readFile(map, 'utf8');
for (const [, target] of markdown.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)) {
  if (/^https?:\/\//.test(target)) continue;
  const pathOnly = target.split('#')[0];
  if (!pathOnly) continue;
  await access(new URL(pathOnly, map));
}

// Popup uses this same file via ?mode=popup. apply-local.html is not a side-panel control.
const html = await readFile(new URL('../sidepanel/index.html', import.meta.url), 'utf8');
const controls = [...markdown.matchAll(/`(#[\w-]+)`/g)];
assert.ok(controls.length, 'Feature map must reference side panel controls');
for (const [, selector] of controls) {
  const id = selector.slice(1);
  const hits = html.match(new RegExp(`\\bid=(?:"${id}"|'${id}')`, 'g')) || [];
  assert.equal(hits.length, 1, `${selector} must identify one control`);
}
console.log('Feature map links and ' + controls.length + ' UI references verified.');
