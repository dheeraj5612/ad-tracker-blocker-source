// Closes tabs that a page opened for an address the lists call an ad pop-up. Nothing runs in any page for it.
import { current, isOff } from './state.js';
import { isPopupAd, prepare } from './popup-match.js';

let data;
const load = () => (data ??= fetch(chrome.runtime.getURL('modules/adblock/static/popups.json')).then((r) => r.json()).then(prepare).catch((e) => { data = undefined; throw e; }));
/** Tab opened by a page → { from: host, source: target of the opener, until }. An ad often comes only after a redirect or two. */
const opened = new Map();
const WATCH = 15_000;

/** The links the person is pointing at or has focused in the opener. A tab for one of them was asked for. */
const wantedLinks = (target) => chrome.scripting.executeScript({
  target, injectImmediately: true,
  func: () => [...document.querySelectorAll('a[href]:hover'), document.activeElement?.closest('a[href]')].map((a) => a?.href),
}).then(([r]) => r.result, () => []);

async function check(tabId, url) {
  const tab = opened.get(tabId);
  if (!tab) return;
  if (Date.now() > tab.until) { opened.delete(tabId); return; }
  const { on, off, options } = await current();
  if (!on || options.popups === false) return;
  const gates = ['base', ...['ads', 'trackers', 'badware'].filter((k) => options[k] !== false)];
  if (isOff(off, url) || !isPopupAd(await load(), gates, url, tab.from)) return;
  if ((await (tab.links ??= wantedLinks(tab.source))).includes(url)) return;
  opened.delete(tabId);
  await chrome.tabs.remove(tabId).catch(() => {});
}

chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, sourceFrameId, tabId, url }) => {
  const { off } = await current();
  // The page the person sees is the opener, also when one of its frames did it.
  const top = await chrome.webNavigation.getFrame({ tabId: sourceTabId, frameId: 0 }).catch(() => null);
  let from;
  try { from = new URL(top.url).hostname.replace(/\.$/, ''); } catch { return; }
  if (!from || isOff(off, top.url)) return;
  opened.set(tabId, { from, source: { tabId: sourceTabId, frameIds: [sourceFrameId] }, until: Date.now() + WATCH });
  await check(tabId, url);
  // Its navigation may have started, or finished, meanwhile.
  const now = opened.has(tabId) && await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
  if (now?.url) await check(tabId, now.url);
});
const web = { url: [{ schemes: ['http', 'https'] }] };
const main = ({ tabId, frameId, url }) => { if (!frameId && opened.has(tabId)) check(tabId, url); };
chrome.webNavigation.onBeforeNavigate.addListener(main, web);
chrome.webNavigation.onCommitted.addListener(main, web);
chrome.tabs.onRemoved.addListener((tabId) => opened.delete(tabId));
