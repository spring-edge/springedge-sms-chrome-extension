// The Firefox manifest made by scripts/build.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { firefoxManifest } from '../scripts/build.mjs';

const chrome = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const ff = firefoxManifest(chrome);

test('Firefox: background runs as a module script, not a service worker', () => {
  assert.deepEqual(ff.background, { scripts: [chrome.background.service_worker], type: 'module' });
});

test('Firefox: Gecko id, minimum version and data-collection declaration for signing', () => {
  const g = ff.browser_specific_settings.gecko;
  assert.equal(g.id, 'springedge-sms@springedge.com');
  assert.equal(g.strict_min_version, '140.0'); // built-in data consent needs Firefox 140
  assert.deepEqual(g.data_collection_permissions.required, ['authenticationInfo', 'personallyIdentifyingInfo', 'personalCommunications']);
});

test('Firefox: Chrome-only key removed, everything else as in the Chrome manifest', () => {
  assert.equal(ff.minimum_chrome_version, undefined);
  for (const k of ['manifest_version', 'name', 'version', 'description', 'icons', 'action', 'options_page', 'permissions', 'host_permissions']) {
    assert.deepEqual(ff[k], chrome[k], k);
  }
});

test('the Chrome manifest itself is not changed', () => {
  assert.equal(chrome.background.service_worker, 'background.js');
  assert.equal(chrome.browser_specific_settings, undefined);
});
