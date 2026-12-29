// Site-specific cosmetic filters live here, so that a page only ever receives its own host's selectors.
import { cosmeticFor } from './lookup.js';
import './popups.js';
import { catchUp, register, visit } from './scriptlets.js';
import { allowed, current } from './state.js';

let data;
// Read once per worker lifetime, on the first page that needs it.
const load = () => (data ??= fetch(chrome.runtime.getURL('modules/adblock/static/cosmetic.json')).then((r) => r.json()).catch((e) => { data = undefined; throw e; }));

async function hide({ tabId, frameId, documentId, url }) {
  if ((await current()).options.cosmetic === false || !(await allowed({ tabId, frameId, url }))) return;
  const host = new URL(url).hostname.replace(/\.$/, '');
  const { css, procedural } = cosmeticFor(await load(), host), target = { tabId, documentIds: [documentId] };
  // The document can be gone before the style arrives; that is not an error.
  if (css) await chrome.scripting.insertCSS({ target, css, origin: 'USER' }).catch(() => {});
  if (!procedural.length) return;
  // Selectors CSS cannot express need uBlock's filterer, loaded only into the pages that have some.
  await chrome.scripting.executeScript({ target, files: ['modules/adblock/procedural.js'], injectImmediately: true })
    .then(() => chrome.scripting.executeScript({ target, func: (list) => self.edgekitProcedural(list), args: [procedural], injectImmediately: true }))
    .catch(() => {});
}
const web = { url: [{ schemes: ['http', 'https'] }] };
chrome.webNavigation.onBeforeNavigate.addListener(visit, web);
chrome.webNavigation.onCommitted.addListener((d) => { catchUp(d); hide(d); }, web);

export default {
  // The core has just unregistered every content script, so the scriptlets are registered again.
  onSync: async () => {
    await register();
    // Written to disk by earlier versions.
    await chrome.storage.local.remove('adblock:scriptlet-hosts');
  },
};
