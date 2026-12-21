// Chrome Web Store limits on the manifest (an upload over them is refused).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const m = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
test('store limits: name <= 75, description (summary) <= 132 characters', () => {
  assert.ok(m.name.length <= 75, `name is ${m.name.length}`);
  assert.ok(m.description.length <= 132, `description is ${m.description.length}`);
});
