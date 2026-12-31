import assert from 'node:assert/strict';
import test from 'node:test';
import { exportSettings, parseBackup, preset, summarize } from '../src/core/backup.js';

const m = { id: 'x', options: [
  { key: 'ads', type: 'bool', default: true },
  { key: 'gpc', type: 'bool', default: false },
  { key: 'list', type: 'list', default: [] },
] };

test('a backup round-trips known settings only', () => {
  const text = exportSettings(m, { off: ['a.com'] }, { ads: false, list: [' b.com ', 'b.com'] });
  assert.deepEqual(parseBackup(m, text), { options: { ads: false, gpc: false, list: ['b.com'] }, off: ['a.com'] });
  const dirty = JSON.stringify({ ...JSON.parse(text), options: { ads: 'no', extra: 1, list: [1, 'c.com'] } });
  assert.deepEqual(parseBackup(m, dirty).options, { ads: true, gpc: false, list: ['c.com'] });
});

test('foreign or broken files are rejected', () => {
  assert.throws(() => parseBackup(m, '{'), /not a settings backup/);
  assert.throws(() => parseBackup({ ...m, id: 'y' }, exportSettings(m, {}, {})), /this extension/);
});

test('presets change switches only, and are counted', () => {
  assert.deepEqual(preset(m, 'all'), { ads: true, gpc: true });
  assert.deepEqual(preset(m, 'defaults', ['ads']), { gpc: false });
  assert.deepEqual(summarize(m, { ads: true, gpc: false }), { on: 1, total: 2 });
});
