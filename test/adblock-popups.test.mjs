import test from 'node:test';
import assert from 'node:assert/strict';
import { popupPairs } from '../src/modules/adblock/personal.js';

test('popup exceptions require two exact domains and normalize IDNs', () => {
  const pairs = popupPairs(['Portal.example. > Bücher.example', 'portal.example>xn--bcher-kva.example',
    'portal.example', 'a.example > *.example', 'a.example > b.example/login', 'a.example>b.example>c.example', null]);
  assert.deepEqual([...pairs], ['portal.example>xn--bcher-kva.example']);
  assert.equal(popupPairs(Array.from({ length: 501 }, (_, i) => 'a.example>b' + i + '.example')).size, 500);
});

test('popup pairs protect only matched navigations, including during async checks', async t => {
  const event = () => ({ addListener(fn) { this.fire = fn; } });
  const created = event(), before = event(), changed = event(), removed = [];
  const options = { popupPairs: ['portal.example > login.example'] };
  let links = async () => [{ result: [] }];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.chrome; });
  globalThis.fetch = async () => ({ json: async () => ({ base: {
    block: { hosts: ['login.example', 'ad.example'], rest: [] }, allow: { hosts: [], rest: [] },
  } }) });
  globalThis.chrome = {
    storage: { onChanged: changed, local: { get: async () => ({ 'o:adblock': options }) } },
    runtime: { getURL: path => path },
    scripting: { executeScript: () => links() },
    tabs: { onRemoved: event(), remove: async id => removed.push(id) },
    webNavigation: { onCreatedNavigationTarget: created, onBeforeNavigate: before, onCommitted: event(),
      getFrame: async ({ tabId }) => tabId === 1 ? { url: 'https://portal.example/' } : null },
  };
  await import('../src/modules/adblock/popups.js');
  const open = (tabId, host) => created.fire({ sourceTabId: 1, sourceFrameId: 0, tabId, url: 'https://' + host + '/start' });
  await open(2, 'login.example');
  assert.deepEqual(removed, []);
  before.fire({ tabId: 2, frameId: 0, url: 'https://ad.example/redirect' });
  await new Promise(resolve => setImmediate(resolve));
  await open(3, 'sub.login.example');
  assert.deepEqual(removed, [2, 3]);
  links = async () => {
    before.fire({ tabId: 4, frameId: 0, url: 'https://login.example/' });
    return [{ result: [] }];
  };
  await open(4, 'ad.example');
  assert.deepEqual(removed, [2, 3]);
  options.popupPairs = [];
  changed.fire({}, 'local');
  links = async () => [{ result: [] }];
  await open(5, 'login.example');
  assert.deepEqual(removed, [2, 3, 5]);
});
