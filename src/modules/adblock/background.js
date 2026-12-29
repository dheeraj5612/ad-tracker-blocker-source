import { setRules } from '../../core/api.js';
import { PERSONAL_BASE, personalRules } from './personal.js';
// Site-specific cosmetic filters live here, so that a page only ever receives its own host's selectors.
import { hostCache } from './lookup.js';
import './popups.js';
import { catchUp, register, visit } from './scriptlets.js';
import { allowed, current } from './state.js';

let data;
// Overlap bundled rule parsing and host selection with main-frame navigation.
// The committed document still goes through the current permissions and URL.
function load() {
  if (!data) {
    const pending = fetch(chrome.runtime.getURL('modules/adblock/static/cosmetic.json'))
      .then(r => r.json()).then(rules => hostCache(rules))
      .catch(error => { if (data === pending) data = undefined; throw error; });
    data = pending;
  }
  return data;
}
async function filters({ tabId, frameId, url }) {
  if ((await current()).options.cosmetic === false || !(await allowed({ tabId, frameId, url }))) return;
  const host = new URL(url).hostname.replace(/\.$/, '');
  return (await load())(host);
}
async function hide(d) {
  const result = await filters(d);
  if (!result) return;
  const { css, procedural } = result, target = { tabId: d.tabId, documentIds: [d.documentId] };
  // The document can be gone before the style arrives; that is not an error.
  if (css) await chrome.scripting.insertCSS({ target, css, origin: 'USER' }).catch(() => {});
  if (!procedural.length) return;
  // Selectors CSS cannot express need uBlock's filterer, loaded only into the pages that have some.
  await chrome.scripting.executeScript({ target, files: ['modules/adblock/procedural.js'], injectImmediately: true })
    .then(() => chrome.scripting.executeScript({ target, func: (list) => self.edgekitProcedural(list), args: [procedural], injectImmediately: true }))
    .catch(() => {});
}
const web = { url: [{ schemes: ['http', 'https'] }] };
chrome.webNavigation.onBeforeNavigate.addListener(d => {
  visit(d);
  if (d.frameId === 0) filters(d).catch(() => {}); // Committed load retries on failure.
}, web);
chrome.webNavigation.onCommitted.addListener((d) => { catchUp(d); hide(d); }, web);

export default {
  // The core has just unregistered every content script, so the scriptlets are registered again.
  onSync: async ({ on, options }) => {
    if (!on || options.cosmetic === false) data = undefined;
    // Finish both cleanups before the next settings sync, even if one fails.
    const results = await Promise.allSettled([register(), setRules(PERSONAL_BASE, personalRules({ on, options }))]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    // Written to disk by earlier versions.
    await chrome.storage.local.remove('adblock:scriptlet-hosts');
  },
};
