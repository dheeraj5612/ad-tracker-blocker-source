import { ask, run } from '../../../../src/core/content.js';
run('core', (options) => { document.documentElement.dataset.core = JSON.stringify(options); });
// Stands in for a page that took over its content script: tries what only the popup may do.
addEventListener('attack', async (e) => {
  const out = [];
  for (const m of [{ t: 'sync' }, { t: 'command', d: { id: 'core:mark', tab: { id: e.detail } } }, { m: 'core', t: 'constructor', d: 'x' }]) out.push(!!(await chrome.runtime.sendMessage(m).catch(() => null))?.ok);
  out.push((await ask('core', 'echo', 7)).ok);
  document.documentElement.dataset.attack = JSON.stringify(out);
});
