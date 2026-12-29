import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as settings from '../src/core/settings.js';
import { loadModules, main, manifestFor } from '../scripts/build.mjs';

const { computeRulesets, computeScripts, disabledHosts, matchesWhen, resolveOptions } = settings;

const mods = await loadModules();
const m = { id: 'a', options: [{ key: 'x', type: 'bool', default: true }], scripts: [{ matches: ['<all_urls>'], js: 'c.js' }, { matches: ['<all_urls>'], css: 's.css', when: 'x' }], rulesets: [{ id: 'r', path: 'r.json' }] };

test('switched off registers nothing', () => {
  assert.deepEqual(computeScripts(m, { on: false }, {}), []);
  assert.deepEqual(computeRulesets(m, { on: false }, {}), { enable: [], disable: ['a.r'] });
  assert.deepEqual(computeRulesets(m, {}, {}).enable, ['a.r']);
});
test('options gate individual scripts', () => {
  assert.equal(computeScripts(m, {}, {}).length, 2);
  assert.equal(computeScripts(m, {}, { x: false }).length, 1);
});
test('disabled sites are excluded at registration', () => {
  assert.deepEqual(computeScripts(m, { off: ['x.com'] }, {})[0].excludeMatches, ['*://x.com/*', '*://*.x.com/*']);
  assert.equal(computeScripts(m, {}, {})[0].excludeMatches, undefined);
});
test('manifests ask only for what the extension uses', () => {
  const x = manifestFor({ id: 'a', name: 'A', description: 'd', scripts: [{ matches: ['https://a.com/*'], js: 'c.js' }], hosts: ['https://api.b.com/*'] }, '1.0.0');
  assert.deepEqual(x.host_permissions, ['https://a.com/*', 'https://api.b.com/*']);
  assert.deepEqual(x.permissions, ['storage', 'scripting', 'activeTab']);
  assert.ok(manifestFor({ ...m, name: 'A', description: 'd' }, '1.0.0').permissions.includes('declarativeNetRequest'));
});
test('optional scripts and unused permissions stay out of the required list', () => {
  const base = { id: 'a', name: 'A', description: 'd' };
  const x = manifestFor({ ...base, scripts: [{ matches: ['<all_urls>'], js: 'c.js', when: 'x', optional: true }] }, '1.0.0');
  assert.equal(x.host_permissions, undefined);
  assert.deepEqual(x.optional_host_permissions, ['<all_urls>']);
  assert.deepEqual(manifestFor({ ...base, omnibox: 'c' }, '1.0.0').permissions, ['storage']);
});
test('when expressions', () => {
  assert.ok(matchesWhen('a=b', { a: 'b' }) && matchesWhen('!a', {}) && !matchesWhen('a', {}));
});
test('the value in key=value may contain an equals sign', () => assert.ok(matchesWhen('a=b=c', { a: 'b=c' }) && !matchesWhen('a=b=c', { a: 'b' })));
test('www is dropped, except where the rest is a whole registry', () => {
  for (const [host, site] of Object.entries({ 'www.example.com': 'example.com', 'example.com': 'example.com', 'mail.example.com': 'mail.example.com', 'www.gov.uk': 'www.gov.uk', 'www.com': 'www.com', 'www.co.uk': 'www.co.uk', 'www.bbc.co.uk': 'bbc.co.uk', 'www.amazon.de': 'amazon.de', 'example.com.': 'example.com', 'xn--bcher-kva.de': 'xn--bcher-kva.de', '[::1]': '[::1]', localhost: 'localhost', '127.0.0.1': '127.0.0.1' })) assert.equal(settings.siteOf(host), site, host);
});
test('a disabled site covers its subdomains and nothing that merely looks like it', () => {
  const on = (host, ...off) => !settings.coveringSite({ off }, host);
  assert.ok(!on('mail.example.com', 'example.com') && !on('example.com.', 'example.com') && !on('[::1]', '[::1]'));
  assert.ok(on('notexample.com', 'example.com') && on('example.com', 'mail.example.com') && on('1.127.0.0.1', '127.0.0.1') && on('a.com'));
});
test('disabled hosts are spelled the way the browser does; anything else is dropped', () => {
  assert.deepEqual(disabledHosts({ off: ['bücher.de', 'xn--bcher-kva.de', 'EXAMPLE.com', 'example.com.', '[::1]', '*.com', 'bad host', '', null, 'a.com:8080'] }).filter((h) => h !== 'null'), ['xn--bcher-kva.de', 'example.com', '[::1]', 'a.com']);
  assert.deepEqual(disabledHosts({ off: 'x.com' }), []);
  assert.deepEqual(computeScripts(m, { off: ['[::1]', 'localhost'] }, {})[0].excludeMatches, ['*://[::1]/*', '*://localhost/*', '*://*.localhost/*']);
});
test('saved values that no longer fit their option become the default', () => {
  const o = { options: [{ key: 'b', type: 'bool', default: true }, { key: 'n', type: 'number', default: 5 }, { key: 's', type: 'select', choices: ['a', 'b'], default: 'a' }, { key: 'c', type: 'select', choices: [1, 2], default: 1 }, { key: 'l', type: 'list', default: ['x'] }] };
  assert.deepEqual(resolveOptions(o, { b: 'yes', n: null, s: 'gone', c: '2', l: 'x', extra: 1 }), { b: true, n: 5, s: 'a', c: 2, l: ['x'], extra: 1 });
  assert.deepEqual(resolveOptions(o, { b: false, n: 0, s: 'b', l: [] }), { b: false, n: 0, s: 'b', c: 1, l: [] });
});
test('the manifest does not ask twice, asks for nothing for empty lists, and lets the popup see the site', () => {
  const base = { id: 'a', name: 'A', description: 'd' }, wide = { matches: ['<all_urls>'], js: 'c.js', when: 'x', optional: true };
  const x = manifestFor({ ...base, hosts: ['https://a.com/*'], scripts: [{ ...wide, matches: ['https://a.com/*', 'https://b.com/*'] }] }, '1.0.0');
  assert.deepEqual([x.host_permissions, x.optional_host_permissions], [['https://a.com/*'], ['https://b.com/*']]);
  assert.equal(manifestFor({ ...base, hosts: ['<all_urls>'], scripts: [wide] }, '1.0.0').optional_host_permissions, undefined);
  assert.deepEqual(manifestFor({ ...base, scripts: [], injectables: [] }, '1.0.0').permissions, ['storage']);
  assert.ok(manifestFor({ ...base, ruleBase: 1001 }, '1.0.0').permissions.includes('activeTab'));
});
test('a failed build leaves the previous one in place; a good one removes what is gone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'edgekit-build-')), from = path.join(dir, 'src'), to = path.join(dir, 'dist');
  try {
    await cp('test/fixtures/modules/core/style.css', path.join(from, 'a/style.css'));
    await writeFile(path.join(from, 'a/module.js'), `export default { id: 'a', name: 'A', description: 'd', scripts: [{ matches: ['<all_urls>'], css: 'style.css' }] }`);
    await mkdir(path.join(to, 'old'), { recursive: true });
    await main({ from, to });
    assert.deepEqual(await readdir(to), ['a']);
    await rm(path.join(from, 'a/style.css'));
    await assert.rejects(main({ from, to }));
    assert.deepEqual(await readdir(to), ['a']);
    assert.ok(existsSync(path.join(to, 'a/manifest.json')) && existsSync(path.join(to, 'a/modules/a/style.css')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('module contract', () => {
  const bases = new Set();
  for (const x of mods) {
    assert.match(x.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(x.name && x.description && Array.isArray(x.replaces), x.id);
    const keys = new Set((x.options ?? []).map((o) => o.key));
    for (const o of x.options ?? []) assert.ok(['bool', 'number', 'select', 'text', 'list'].includes(o.type) && o.label && o.default !== undefined, `${x.id}.${o.key}`);
    for (const s of x.scripts ?? []) {
      if (s.optional) assert.equal(x.options?.find((o) => o.key === s.when)?.type, 'bool', `${x.id}: optional scripts need when: '<bool option>'`);
      assert.ok(s.matches?.length && (s.js || s.css), x.id);
      if (s.when) assert.ok(keys.has(s.when.replace(/^!/, '').split('=')[0]), `${x.id} when ${s.when}`);
      for (const f of [s.js, s.css]) if (f) assert.ok(existsSync(`src/modules/${x.id}/${f}`), `${x.id}/${f}`);
    }
    if (x.ruleBase) { assert.ok(x.ruleBase >= 1001 && !bases.has(x.ruleBase), `${x.id} ruleBase`); bases.add(x.ruleBase); }
  }
});

test('every extension has a full set of icons, its own name and a description the stores accept', () => {
  assert.equal(new Set(mods.map((m) => m.name)).size, mods.length);
  for (const m of mods) {
    assert.ok(m.name.length <= 45, `${m.id} name`);
    assert.ok(m.description.length <= 132, `${m.id} description`);
    for (const s of [16, 32, 48, 128]) {
      const png = readFileSync(new URL(`../src/modules/${m.id}/icons/${s}.png`, import.meta.url));
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [s, s], `${m.id} ${s}`);
    }
  }
});
