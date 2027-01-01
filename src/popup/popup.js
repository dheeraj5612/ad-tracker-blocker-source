import m from 'virtual:popup';
import { exportSettings, parseBackup, preset, summarize } from '../core/backup.js';
import { isRtl, t, uiLocale } from '../core/i18n.js';
import { PENDING, coveringSite, isOn, resolveOptions, siteOf } from '../core/settings.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const store = chrome.storage.local, KEY = `o:${m.id}`;
let state = {}, opts = resolveOptions(m), loaded = false, tab, host = '';

const say = (text = '') => { $('err').textContent = text; $('err').hidden = !text; };
/** Every action goes through here, so a failure always shows. */
async function attempt(fn) {
  try { await fn(); say(); return true; } catch (e) { say(t('errActionFailed', 'That did not work: $1', e?.message ?? e)); return false; }
}
async function send(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (!r?.ok) throw new Error(r?.error ?? t('errNoAnswer', 'the extension did not answer'));
}

const locked = (fn) => navigator.locks.request('settings', fn);
async function read() {
  const all = await store.get(['state', KEY, PENDING]);
  state = all.state ?? {}; opts = resolveOptions(m, all[KEY]);
  loaded = true;
  return all[PENDING];
}
let unsynced = false, timer;
async function sync() {
  clearTimeout(timer); unsynced = false;
  if (await attempt(() => send({ t: 'sync' }))) $('reload').hidden = !host;
}
const edits = [];
/** Puts the waiting edits on top of what was last read. Returns the write; not awaited when the popup is closing. */
const write = () => { for (const edit of edits.splice(0)) edit(); return store.set({ state, [KEY]: opts, [PENDING]: crypto.randomUUID() }); };
/** `edit` changes the newest stored copy, never the one read when the popup opened: the extension or another window may have saved since. */
async function change(edit, delay = 0) {
  edits.push(edit); unsynced = true; clearTimeout(timer);
  const saved = await attempt(() => locked(async () => { if (edits.length) { await read(); await write(); } }));
  if (!saved) return refresh().catch(() => {}); // Show what is stored, not what was clicked.
  if (delay) { clearTimeout(timer); timer = setTimeout(sync, delay); } else await sync();
}
// Closing the popup does not wait: send off what is left, and have it applied.
addEventListener('pagehide', () => {
  if (edits.length && loaded) write().catch(() => {});
  if (unsynced) chrome.runtime.sendMessage({ t: 'sync' }).catch(() => {});
});

const renders = [];
const render = () => { for (const r of renders) r(); };
const refresh = () => locked(read).then(render); // Under the lock, so it runs after this popup's own unfinished saves.
/** Typing saves at once, because closing the popup fires no `change`; it is applied after a pause. Values that do not fit are explained and not saved. */
function typed(o, input, get, put) {
  const note = el('p', { className: 'bad', id: `bad-${o.key}`, hidden: true });
  const save = (delay) => {
    const ok = input.checkValidity(), value = get();
    if (ok || !delay) { note.hidden = ok; note.textContent = input.validationMessage; input.setAttribute('aria-invalid', !ok); }
    if (ok) change(() => { opts[o.key] = value; }, delay);
  };
  input.setAttribute('aria-describedby', note.id);
  input.oninput = () => save(600);
  input.onchange = () => save(0);
  renders.push(() => { if (document.activeElement !== input) put(opts[o.key]); });
  return Object.assign([input], { after: [note] });
}
// Only materialize the picker when opened, even for very long lists.
function removal(label, values, remove) {
  const summary = el('summary'), picker = el('select', { ariaLabel: label });
  const button = el('button', { textContent: t('remove', 'Remove'), onclick: () => {
    const value = picker.value;
    change(() => remove(value));
  } });
  const panel = el('details', {}, summary, el('div', { className: 'opt' }, picker, button));
  const update = () => {
    const entries = values(), selected = picker.value;
    panel.hidden = !entries.length;
    summary.textContent = label + ' (' + entries.length + ')';
    if (!entries.length) panel.open = false;
    if (!panel.open) { picker.replaceChildren(); return; }
    picker.replaceChildren(...entries.map(v => new Option(v, v, false, v === selected)));
  };
  panel.ontoggle = update;
  renders.push(update);
  return panel;
}
function field(o) {
  let parts;
  if (o.type === 'bool') parts = bool(o);
  else if (o.type === 'select') {
    const input = el('select', { onchange: () => { const v = o.choices[input.selectedIndex]; change(() => { opts[o.key] = v; }); } }, ...o.choices.map((c) => el('option', { textContent: c })));
    renders.push(() => { input.selectedIndex = o.choices.indexOf(opts[o.key]); });
    parts = [input];
  } else if (o.type === 'number') {
    const input = el('input', { type: 'number', required: true, min: o.min ?? '', max: o.max ?? '', step: o.step ?? 'any' });
    parts = typed(o, input, () => input.valueAsNumber, (v) => { input.value = v; });
  } else if (o.type === 'list') {
    const input = el('textarea', { rows: 3 });
    parts = typed(o, input, () => input.value.split('\n').map((s) => s.trim()).filter(Boolean), (v) => { input.value = v.join('\n'); });
    parts.after.push(removal(t('removeEntry', 'Remove an entry'), () => opts[o.key], v => {
      const i = opts[o.key].indexOf(v);
      if (i >= 0) opts[o.key].splice(i, 1);
    }));
  } else {
    const input = el('input', { type: 'text' });
    parts = typed(o, input, () => input.value, (v) => { input.value = v; });
  }
  // Not wrapped in the label: a select's choices and a list's lines would become part of its name.
  parts[0].id = `opt-${o.key}`;
  return el('div', {}, el('div', { className: 'opt' }, el('label', { textContent: t(`opt_${o.key}`, o.label), htmlFor: parts[0].id }), ...parts), ...(parts.after ?? []));
}
function bool(o) {
  const origins = (m.scripts ?? []).filter((s) => s.optional && s.when === o.key).flatMap((s) => s.matches);
  const refused = t('errSiteAccessRefused', 'Site access was not allowed, so this stays off.');
  // Ask first, still inside the click. The setting is saved meanwhile, because the browser's prompt can close this popup.
  const request = () => (origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(true));
  const turnOn = async () => {
    const asked = request().then((ok) => (ok ? '' : refused), (e) => t('errActionFailed', 'That did not work: $1', e.message));
    await change(() => { opts[o.key] = true; });
    const problem = await asked;
    if (problem) { await change(() => { opts[o.key] = false; }); render(); say(problem); }
  };
  const input = el('input', { type: 'checkbox', onchange: () => (input.checked ? turnOn() : change(() => { opts[o.key] = false; })) });
  renders.push(() => { input.checked = opts[o.key]; });
  const parts = [input];
  if (origins.length) {
    // On, but the access was refused while the popup was closed, or taken back later in the browser's settings.
    const lost = el('div', { hidden: true }, el('p', { className: 'bad', textContent: t('noSiteAccessWarning', 'On, but without site access it does nothing.') }), el('button', { textContent: t('allowSiteAccess', 'Allow site access'), onclick: turnOn }));
    renders.push(async () => { lost.hidden = !opts[o.key] || await chrome.permissions.contains({ origins }); });
    parts.after = [lost];
  }
  return parts;
}

// Index static labels once, never the user's saved values. The query and
// changed-only view are discarded with this popup.
function searchable(options, rows) {
  const query = el('input', { type: 'search', placeholder: t('findSetting', 'Find a setting'), ariaLabel: t('findSetting', 'Find a setting'), autocomplete: 'off' });
  const changed = el('input', { type: 'checkbox' });
  const count = el('p', { role: 'status', className: 'dim' });
  const labels = options.map(o => [t(`opt_${o.key}`, o.label), ...o.choices ?? []].join(' ').toLowerCase());
  const filter = () => {
    const terms = query.value.trim().toLowerCase().split(/\s+/);
    let shown = 0;
    options.forEach((o, i) => {
      const same = !changed.checked ? false : o.type === 'list'
        ? JSON.stringify(opts[o.key]) === JSON.stringify(o.default) : opts[o.key] === o.default;
      rows[i].hidden = same || !terms.every(t => labels[i].includes(t));
      if (!rows[i].hidden) shown++;
    });
    count.textContent = shown === rows.length ? '' : shown ? t('settingsCount', '$1 of $2 settings', [shown, rows.length]) : t('noMatchingSettings', 'No matching settings');
  };
  query.oninput = changed.onchange = filter;
  renders.push(filter);
  return el('div', {}, el('div', { className: 'find' }, query, el('label', {}, changed, t('changed', 'Changed'))), count);
}

function localizeStatic() {
  const lang = uiLocale();
  document.documentElement.lang = lang;
  document.documentElement.dir = isRtl(lang) ? 'rtl' : 'ltr';
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n, node.textContent);
  }
  for (const node of document.querySelectorAll('[data-i18n-aria-label]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel, node.getAttribute('aria-label') ?? ''));
  }
}

function build() {
  localizeStatic();
  document.title = $('name').textContent = t('extName', m.name);
  $('desc').textContent = t('extDescription', m.description);
  const icon = chrome.runtime.getManifest().icons?.[48];
  if (icon) { $('icon').src = `/${icon}`; $('icon').hidden = false; }
  $('on').onchange = (e) => { const on = e.target.checked; change(() => { state.on = on; }); };
  renders.push(() => { $('on').checked = isOn(state); });
  const exclusions = removal(t('excludedSites', 'Excluded sites'), () => state.off ?? [], v => {
    state.off = (state.off ?? []).filter(h => h !== v);
  });
  $('excluded').append(exclusions);
  renders.push(() => { $('excluded').hidden = exclusions.hidden; });
  const rows = (m.options ?? []).map(field);
  if (rows.length >= 8) $('opts').append(searchable(m.options, rows));
  $('opts').append(...rows);
  $('opts').hidden = !m.options?.length;
  $('cmds').hidden = !m.commands?.length;
  for (const c of m.commands ?? []) {
    const b = el('button', { textContent: c.label, onclick: async () => { if (await attempt(() => send({ t: 'command', d: { id: `${m.id}:${c.name}`, tab } }))) window.close(); } });
    renders.push(() => { b.disabled = !isOn(state); });
    $('cmds').append(b);
  }
}
function buildTools() {
  if (!m.options?.length) return;
  $('tools').hidden = false;
  // Switches that need extra site access stay manual: the browser only asks from their own click.
  const gated = (m.scripts ?? []).filter((s) => s.optional).map((s) => s.when);
  const apply = (name) => change(() => { Object.assign(opts, preset(m, name, gated)); }).then(render);
  $('all').onclick = () => apply('all');
  $('defaults').onclick = () => apply('defaults');
  $('export').onclick = () => attempt(async () => {
    await locked(read);
    const url = URL.createObjectURL(new Blob([exportSettings(m, state, opts)], { type: 'application/json' }));
    el('a', { href: url, download: `${m.id}-settings.json` }).click();
    URL.revokeObjectURL(url);
  });
  $('import').onclick = () => $('file').click();
  $('file').onchange = async () => {
    const [file] = $('file').files;
    $('file').value = '';
    if (!file) return;
    let backup;
    if (!await attempt(async () => { backup = parseBackup(m, await file.text()); })) return;
    await change(() => { Object.assign(opts, backup.options); state.off = backup.off; });
    render();
  };
  renders.push(() => {
    const { on, total } = summarize(m, opts);
    $('summary').textContent = t('protectionsOn', '$1 of $2 protections on', [on, total]);
  });
}
async function buildSite() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) host = u.hostname; } catch {}
  if (!host) return;
  $('here').hidden = false;
  $('site').onchange = (e) => {
    const on = e.target.checked;
    // A subdomain can be off because its parent is: switching on removes whichever entry covers this page.
    change(() => { state.off = on ? (state.off ?? []).filter((h) => !coveringSite({ off: [h] }, host)) : [...(state.off ?? []), siteOf(host)]; });
  };
  $('reload').onclick = () => attempt(async () => { await chrome.tabs.reload(tab.id); window.close(); });
  renders.push(() => {
    const off = coveringSite(state, host);
    $('host').textContent = t('onForSite', 'On for $1', off ?? siteOf(host));
    $('site').checked = !off;
    $('site').disabled = !isOn(state);
  });
}

build();
buildTools();
await attempt(async () => {
  const [pending] = await Promise.all([read(), buildSite()]);
  render();
  store.onChanged.addListener((c) => { if (c.state || c[KEY]) refresh(); });
  for (const e of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) e.addListener(render);
  if (pending) await send({ t: 'sync' }); // The last change was saved but never fully applied.
});
// Cost on this page: content scripts write performance measures, so this is free until the popup opens.
if (host && m.scripts) try {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [`edgekit:${m.id}`], func: (n) => performance.getEntriesByName(n, 'measure').map((e) => e.duration) });
  if (result.length) $('ms').textContent = t('usedMs', 'Used $1 ms on this page', result.reduce((a, b) => a + b, 0).toFixed(1));
} catch {}
