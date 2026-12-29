// Scriptlets must run before a page's own scripts, so they are content scripts registered ahead of time.
// Registering all ~12,000 listed hosts made Chrome match 24,000 patterns on every navigation (+6 ms a page),
// so a host is added when it is first visited, usually before its response arrives, and kept until the browser closes.
// The visited names are kept in memory only. A first visit that beats the registration, and every private one,
// gets the same files injected as soon as its document exists; they notice if they are there already.
import { allowed, current } from './state.js';
import { covering, remember } from './scriptlet-hosts.js';

const SEEN = 'adblock:scriptlet-hosts';
const WORLDS = ['MAIN', 'ISOLATED'];
// A registration this much older than a document has certainly reached the process that shows it.
const SETTLED = 2000;
const id = (world) => `adblock.scriptlets.${world.toLowerCase()}`;
const file = (world) => `modules/adblock/static/scriptlets-${world.toLowerCase()}.js`;
const patterns = (hosts) => hosts.map((h) => (/^[\d.]+$|^\[|^localhost$/.test(h) ? `*://${h}/*` : `*://*.${h}/*`));
const hostOf = (url) => new URL(url).hostname.replace(/\.$/, '');

const isWanted = ({ on, options }) => on && options.ads !== false && options.scriptlets !== false;

let listed;
const loadListed = () => (listed ??= fetch(chrome.runtime.getURL('modules/adblock/static/scriptlets.json')).then((r) => r.json())
  .then((d) => Object.fromEntries(WORLDS.map((w) => [w, new Set(d[w])])))
  .catch((e) => { listed = undefined; throw e; }));

/** Listed name → when its registration was completed, for those done by this worker. */
const done = new Map();
const readSeen = async () => (await chrome.storage.session.get(SEEN))[SEEN] ?? [];

async function apply() {
  const now = await current(), wanted = isWanted(now), seen = await readSeen();
  const registered = new Set((await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id));
  const sets = await loadListed(), add = [], update = [], remove = [];
  for (const world of WORLDS) {
    const hosts = wanted ? seen.filter((h) => covering(sets[world], h)) : [];
    if (!hosts.length) {
      if (registered.has(id(world))) remove.push(id(world));
      continue;
    }
    (registered.has(id(world)) ? update : add).push({
      id: id(world), world, js: [file(world)], matches: patterns(hosts), excludeMatches: patterns(now.off),
      runAt: 'document_start', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: false,
    });
  }
  if (remove.length) await chrome.scripting.unregisterContentScripts({ ids: remove });
  if (add.length) await chrome.scripting.registerContentScripts(add);
  if (update.length) await chrome.scripting.updateContentScripts(update);
}

let queue = Promise.resolve();
const next = (job) => (queue = queue.catch(() => {}).then(job));
/** Bring the registrations in line with the settings and the visited hosts, one change at a time. */
export const register = () => next(apply);

const isPrivate = async (tabId) => (await chrome.tabs.get(tabId).catch(() => null))?.incognito !== false;

/** Called before each navigation. Cheap unless it is a listed host seen for the first time. */
export async function visit({ url, tabId }) {
  if (!isWanted(await current())) return;
  const sets = await loadListed(), host = hostOf(url);
  const names = [...new Set(WORLDS.map((w) => covering(sets[w], host)).filter(Boolean))];
  if (!names.length) return;
  await next(async () => {
    const seen = await readSeen(), fresh = names.filter((n) => !seen.includes(n));
    // Sites seen in private windows are not written down, not even in memory.
    if (!fresh.length || await isPrivate(tabId)) return;
    await chrome.storage.session.set({ [SEEN]: fresh.reduce((list, n) => remember(list, n), seen) });
    await apply();
    for (const n of fresh) done.set(n, Date.now());
  });
}

/** Called for each new document: injects what was not registered in time. */
export async function catchUp({ url, tabId, documentId, frameId, timeStamp }) {
  if (!isWanted(await current())) return;
  const sets = await loadListed(), host = hostOf(url);
  const wanted = WORLDS.map((world) => [world, covering(sets[world], host)]).filter(([, name]) => name);
  if (!wanted.length) return;
  const seen = await readSeen();
  const late = wanted.filter(([, name]) => !seen.includes(name) || done.get(name) > timeStamp - SETTLED);
  if (!late.length || !(await allowed({ tabId, frameId, url }))) return;
  // The page may already be running, so both worlds go at once.
  await Promise.all(late.map(([world]) => chrome.scripting.executeScript({ target: { tabId, documentIds: [documentId] }, files: [file(world)], world, injectImmediately: true }).catch(() => {})));
  // Reached by a redirect: the navigation started at another address.
  await visit({ url, tabId });
}
