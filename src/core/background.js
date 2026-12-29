import m from 'virtual:module';
import bg from 'virtual:background';
import { PENDING, computeRulesets, computeScripts, disabledHosts, isOn, resolveOptions } from './settings.js';
import { setRules } from './api.js';

const store = chrome.storage.local, KEY = `o:${m.id}`;
async function load() {
  const all = await store.get(['state', KEY]);
  return { state: all.state ?? {}, options: resolveOptions(m, all[KEY]) };
}
/** The popup writes settings under the same lock, so neither side can write back a stale copy. */
const locked = (fn) => navigator.locks.request('settings', fn);

let queue = Promise.resolve(), waiting = null;
/**
 * Reconcile the browser with settings. Runs only on install, update or a settings change, never per page.
 * One runs at a time; calls made while another waits its turn share that one, which reads the newest settings when it starts.
 */
const sync = () => (waiting ??= queue = queue.catch(() => {}).then(() => { waiting = null; return reconcile(); }));

async function reconcile() {
  const { state, options, pending } = await locked(async () => {
    const all = await store.get(['state', KEY, PENDING]);
    const options = resolveOptions(m, all[KEY]), pending = all[PENDING] ?? crypto.randomUUID();
    // Content scripts read this one key, already merged with defaults. The mark stays until every step is done, so a worker stopped halfway is noticed.
    await store.set({ [KEY]: options, [PENDING]: pending });
    return { state: all.state ?? {}, options, pending };
  });
  const on = isOn(state), offHosts = disabledHosts(state), errors = [];
  const step = async (wanted, fn) => { if (wanted) try { await fn(); } catch (e) { errors.push(e); } }; // One failure must not skip the rest, least of all the clean-up when switched off.
  await step(m.scripts, async () => syncScripts(await allowedScripts(state, options)));
  await step(m.rulesets, async () => {
    const rs = computeRulesets(m, state, options);
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: rs.enable, disableRulesetIds: rs.disable });
    await setRules(1, on && offHosts.length ? [{ priority: 1e6, action: { type: 'allowAllRequests' }, condition: { requestDomains: offHosts, resourceTypes: ['main_frame'] } }] : []);
  });
  await step(m.menus, async () => {
    await chrome.contextMenus.removeAll();
    if (on) for (const x of m.menus) await new Promise((done, no) => chrome.contextMenus.create({ id: `${m.id}:${x.name}`, title: x.label, contexts: x.contexts ?? ['page'] }, () => (chrome.runtime.lastError ? no(new Error(chrome.runtime.lastError.message)) : done())));
  });
  await step(bg.onSync, () => bg.onSync({ on, options, offHosts }));
  if (errors.length) throw errors[0];
  await locked(async () => { if ((await store.get(PENDING))[PENDING] === pending) await store.remove(PENDING); });
}

/**
 * Optional scripts wait until their site access is granted. The others are registered whatever the owner allows in the browser's settings:
 * access to some sites only is not access to <all_urls>, and the browser itself checks each page.
 */
async function allowedScripts(state, options) {
  const out = [];
  for (const s of computeScripts(m, state, options)) if (!m.scripts[s.id.split('.').at(-1)].optional || await chrome.permissions.contains({ origins: s.matches })) out.push(s);
  return out;
}
/** Changes registrations in place, so a page that loads meanwhile, or a worker stopped here, never finds them all gone. */
async function syncScripts(wanted) {
  const have = new Set((await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id)), ids = new Set(wanted.map((s) => s.id));
  const gone = [...have].filter((id) => !ids.has(id)), known = wanted.filter((s) => have.has(s.id)), fresh = wanted.filter((s) => !have.has(s.id));
  if (gone.length) await chrome.scripting.unregisterContentScripts({ ids: gone });
  if (known.length) await chrome.scripting.updateContentScripts(known.map((s) => ({ js: [], css: [], excludeMatches: [], matchOriginAsFallback: false, ...s }))); // A field left out would keep its old value.
  if (fresh.length) await chrome.scripting.registerContentScripts(fresh);
}

const report = (p) => p.catch((e) => console.error(`${m.name}:`, e));
chrome.runtime.onInstalled.addListener(() => report(sync()));
if (m.scripts) for (const e of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) e.addListener(() => report(sync()));
// Registrations outlive a browser restart. This only finishes a sync the last session did not, or restores scripts the browser lost.
if (m.scripts || m.rulesets || m.menus || bg.onSync) chrome.runtime.onStartup.addListener(() => report((async () => {
  const all = await store.get(m.scripts ? [PENDING, 'state', KEY] : PENDING);
  if (all[PENDING]) return sync();
  if (m.scripts && (await chrome.scripting.getRegisteredContentScripts()).length <
      (await allowedScripts(all.state ?? {}, resolveOptions(m, all[KEY]))).length) await sync();
})()));

/** Names come from messages and the browser: only a handler the module itself defines counts, never something inherited. */
const has = (handlers, name) => { if (!handlers || !Object.hasOwn(handlers, name)) throw new Error(`unknown request: ${name}`); return handlers; };

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const ownPage = sender.origin === location.origin; // Popup or a page of this extension; content scripts carry the site's origin.
  let work;
  if (msg?.m) work = async () => {
    const { state, options } = await load();
    if (!ownPage && !isOn(state)) throw new Error('switched off'); // Pages opened before the switch still have the script.
    return has(bg.messages, msg.t)[msg.t](msg.d, { sender, options });
  };
  else if (ownPage && msg?.t === 'sync') work = sync;
  else if (ownPage && msg?.t === 'command') work = () => runCommand(msg.d.id, msg.d.tab);
  else return;
  Promise.resolve().then(work).then((value) => reply({ ok: true, value }), (e) => reply({ ok: false, error: String(e?.message ?? e) }));
  return true;
});

async function runCommand(full, tab) {
  const { state, options } = await load(), name = full.split(':')[1];
  if (!isOn(state)) return;
  tab ??= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  await has(bg.commands, name)[name](tab, { options });
}
async function runMenu(info, tab) {
  const { state, options } = await load(), name = info.menuItemId.split(':')[1];
  if (isOn(state)) await has(bg.menus, name)[name](info, tab, { options });
}
if (m.commands) chrome.commands.onCommand.addListener((c, tab) => report(runCommand(c, tab)));
if (m.menus) chrome.contextMenus.onClicked.addListener((info, tab) => report(runMenu(info, tab)));
if (m.omnibox) chrome.omnibox.onInputEntered.addListener((text, disposition) => report(load().then(({ state }) => isOn(state) && bg.omnibox(text, disposition))));
