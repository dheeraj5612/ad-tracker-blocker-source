import { enhance } from './enhance.js';
import m from 'virtual:popup';
import { PENDING, coveringSite, isOn, resolveOptions, siteOf } from '../core/settings.js';
import { design } from './design.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const ui = design(m) ?? {};
const store = chrome.storage.local, KEY = `o:${m.id}`;
const locked = (fn) => navigator.locks.request('settings', fn);
let state = {}, opts = resolveOptions(m), loaded = false, tab, host = '';
let unsynced = false, reloadPending = false, timer, noticeTimer, pendingUndo;
const renders = [], edits = [];
const render = () => { for (const update of renders) update(); };
const refresh = () => locked(read).then(render);

const say = (text = '') => { $('err').textContent = text; $('err').hidden = !text; };
async function attempt(fn) {
  try { await fn(); say(); return true; }
  catch (error) { say(`That did not work: ${error?.message ?? error}`); return false; }
}
async function send(msg) {
  const response = await chrome.runtime.sendMessage(msg);
  if (!response?.ok) throw new Error(response?.error ?? 'the extension did not answer');
  return response;
}

async function read() {
  const all = await store.get(['state', KEY, PENDING]);
  state = all.state ?? {};
  opts = resolveOptions(m, all[KEY]);
  loaded = true;
  return all[PENDING];
}
function saved() {
  if (pendingUndo) return;
  clearTimeout(noticeTimer);
  $('notice').textContent = 'Saved';
  noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 2000);
}
async function sync() {
  clearTimeout(timer);
  const needsReload = reloadPending;
  reloadPending = false;
  unsynced = false;
  if (!await attempt(() => send({ t: 'sync' }))) {
    reloadPending ||= needsReload;
    unsynced = true;
    return false;
  }
  if (host && needsReload) {
    $('reload-notice').hidden = false;
    $('reload').hidden = false;
  }
  saved();
  return true;
}
const write = () => {
  for (const edit of edits.splice(0)) edit();
  return store.set({ state, [KEY]: opts, [PENDING]: crypto.randomUUID() });
};
// Read and write under the worker's settings lock to merge concurrent changes.
async function change(edit, delay = 0, needsReload = false) {
  edits.push(edit);
  unsynced = true;
  clearTimeout(timer);
  const wrote = await attempt(() => locked(async () => { if (edits.length) { await read(); await write(); } }));
  if (!wrote) {
    await refresh().catch(() => {});
    return false;
  }
  render();
  reloadPending ||= needsReload;
  clearTimeout(timer);
  if (delay) { timer = setTimeout(sync, delay); return true; }
  return sync();
}
// Keep the pending marker if the popup closes before the worker applies a write.
addEventListener('pagehide', () => {
  if (edits.length && loaded) write().catch(() => {});
  if (unsynced) chrome.runtime.sendMessage({ t: 'sync' }).catch(() => {});
});

function undo(message, action) {
  clearTimeout(noticeTimer);
  pendingUndo = action;
  $('notice').textContent = message;
  $('undo').hidden = false;
}
$('undo').onclick = async () => {
  if (!pendingUndo) return;
  const action = pendingUndo;
  pendingUndo = undefined;
  $('undo').hidden = true;
  $('notice').textContent = '';
  await action();
};

const emailIsValid = (value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
const needsSetup = () => m.id === 'open-access' && !emailIsValid(opts.email);
const optionMeta = (o) => ui.options?.[o.key] ?? {};
const optionLabel = (o) => optionMeta(o).label ?? o.label;
const reloadOption = (o) => optionMeta(o).reload ?? (
  m.id === 'consent' || (m.scripts ?? []).some((script) =>
    script.when?.replace(/^!/, '').split('=')[0] === o.key)
);
const optionChange = (o, edit, delay) => change(edit, delay, reloadOption(o));

function feedback(input, o, help) {
  const note = el('p', { className: 'bad', id: `bad-${o.key}`, role: 'alert', hidden: true });
  input.setAttribute('aria-describedby', [help?.id, note.id].filter(Boolean).join(' '));
  const report = (message = '') => {
    note.hidden = !message;
    note.textContent = message;
    input.setAttribute('aria-invalid', Boolean(message));
  };
  return { note, report };
}
function typed(o, input, help, get, put) {
  const { note, report } = feedback(input, o, help);
  const save = (delay) => {
    if (!input.checkValidity()) { report(input.validationMessage); return; }
    report();
    const value = get();
    optionChange(o, () => { opts[o.key] = value; }, delay);
  };
  input.oninput = () => save(600);
  input.onchange = () => save(0);
  renders.push(() => { if (document.activeElement !== input && note.hidden) put(opts[o.key]); });
  return note;
}
function bool(o) {
  const origins = (m.scripts ?? []).filter((s) => s.optional && s.when === o.key).flatMap((s) => s.matches);
  const input = el('input', { type: 'checkbox' });
  const turnOn = async () => {
    // Request access from the gesture; the browser can close this popup while asking.
    const asked = origins.length
      ? chrome.permissions.request({ origins }).then((granted) => granted ? '' : 'Site access was not allowed, so this stays off.', (e) => e.message)
      : Promise.resolve('');
    await optionChange(o, () => { opts[o.key] = true; });
    const problem = await asked;
    if (problem) {
      await optionChange(o, () => { opts[o.key] = false; });
      say(problem);
    }
  };
  input.onchange = () => input.checked ? turnOn() : optionChange(o, () => { opts[o.key] = false; });
  let lost;
  if (origins.length) {
    lost = el('div', { hidden: true }, el('p', { className: 'bad', textContent: 'This setting needs site access.' }), el('button', { textContent: 'Allow site access', onclick: turnOn }));
    renders.push(async () => { lost.hidden = !opts[o.key] || await chrome.permissions.contains({ origins }).catch(() => false); });
  }
  renders.push(() => { input.checked = opts[o.key]; });
  return { input, extra: lost };
}

function siteEntry(value) {
  try {
    if (/\s|[*%]/.test(value)) return '';
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/') return '';
    return siteOf(url.hostname);
  } catch { return ''; }
}
// The blocker treats source and destination as exact domains, not whole www families.
function exactDomain(value) {
  if (!/^[\p{L}\p{M}\p{N}.-]+$/u.test(value)) return '';
  try {
    const host = new URL(`https://${value}`).hostname.replace(/\.$/, '');
    if (host.length > 253 || !host.includes('.') || /^\d+(\.\d+){3}$/.test(host)) return '';
    return host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : '';
  } catch { return ''; }
}
function hostPair(value) {
  const hosts = value.split('>').map(part => exactDomain(part.trim()));
  return hosts.length === 2 && hosts.every(Boolean) ? hosts.join('>') : '';
}
function entryList(values, remove, fallback, emptyText) {
  const list = el('ul');
  const empty = el('p', { className: 'dim', textContent: emptyText ?? '' });
  const panel = el('div', {}, empty, list);
  let signature;
  renders.push(() => {
    const entries = values();
    const next = JSON.stringify(entries);
    if (next === signature) return;
    signature = next;
    const previousFocus = list.contains(document.activeElement) ? document.activeElement.dataset.index : undefined;
    empty.hidden = Boolean(entries.length) || !emptyText;
    list.hidden = !entries.length;
    list.replaceChildren(...entries.map((value, index) => {
      const button = el('button', { textContent: 'Remove', ariaLabel: `Remove ${value}`, onclick: () => remove(value, index) });
      button.dataset.index = index;
      return el('li', { className: 'row' }, el('span', { textContent: value }), button);
    }));
    if (previousFocus !== undefined) {
      const nextButton = list.children[Math.min(Number(previousFocus), entries.length - 1)]?.lastElementChild;
      (nextButton ?? fallback)?.focus();
    }
  });
  return panel;
}
function listField(o, id, label, help) {
  const meta = optionMeta(o), site = meta.site;
  const pair = m.id === 'adblock' && o.key === 'popupPairs';
  const domain = m.id === 'adblock' && ['blockEmbedded', 'quietSites'].includes(o.key);
  const normalize = pair ? hostPair : domain ? exactDomain : site ? siteEntry : value => value;
  const input = el('textarea', { id, rows: 2 });
  const { note, report } = feedback(input, o, help);
  const add = async (raw) => {
    const entries = [];
    for (const [index, value] of raw.split('\n').entries()) {
      if (!value.trim()) continue;
      const entry = normalize(value.trim());
      if (!entry) {
        report(pair ? `Line ${index + 1}: Enter two exact host names, such as portal.example > login.example.`
          : `Line ${index + 1}: Enter a site name, such as example.com.`);
        input.focus();
        return;
      }
      entries.push(entry);
    }
    if (!entries.length) {
      report(site ? 'Enter a site, such as example.com.' : 'Enter at least one entry.');
      input.focus();
      return;
    }
    if ((pair || domain) && new Set([...opts[o.key], ...entries]).size > 500) {
      report('Keep up to 500 entries. Remove an entry before adding more.');
      return;
    }
    report();
    if (await optionChange(o, () => {
      opts[o.key] = [...new Set([...opts[o.key], ...entries])];
    })) input.value = '';
  };
  const form = el('form', { onsubmit: (e) => { e.preventDefault(); add(input.value); } },
    label, ...(help ? [help] : []), input, note);
  const actions = el('div', { className: 'actions' }, el('button', { type: 'submit', textContent: site ? 'Add sites' : pair ? 'Add host pairs' : 'Add entries' }));
  if (site) {
    const here = el('button', { type: 'button', className:m.id==='focus'?'primary':'', textContent: 'Add this site', onclick: () => add(domain ? host : siteOf(host)) });
    renders.push(() => { here.hidden = !host || !normalize(host) || opts[o.key].includes(normalize(host)); });
    actions.append(here);
  }
  form.append(actions);
  return [form, optionEntries(o, input)];
}
function optionEntries(o, input) {
  const remove = async (value, index) => {
    const removed = await optionChange(o, () => {
      const current = opts[o.key];
      const position = current[index] === value ? index : current.indexOf(value);
      if (position >= 0) current.splice(position, 1);
    });
    if (removed) undo(`Removed ${value}.`, () => optionChange(o, () => {
      opts[o.key].splice(index, 0, value);
    }));
  };
  return entryList(() => opts[o.key], remove, input);
}

function busyButton(label, progress, action) {
  const original = el('span', { textContent: label });
  const waiting = el('span', { textContent: progress, style: 'visibility:hidden', ariaHidden: 'true' });
  const button = el('button', {}, original, waiting);
  let busy = false;
  button.run = async () => {
    if (busy || button.disabled) return;
    busy = true;
    button.setAttribute('aria-disabled', 'true');
    const show = setTimeout(() => {
      original.style.visibility = 'hidden';
      original.setAttribute('aria-hidden', 'true');
      waiting.style.visibility = 'visible';
      waiting.removeAttribute('aria-hidden');
    }, 300);
    try { await action(); }
    finally {
      clearTimeout(show);
      original.style.visibility = '';
      original.removeAttribute('aria-hidden');
      waiting.style.visibility = 'hidden';
      waiting.setAttribute('aria-hidden', 'true');
      button.removeAttribute('aria-disabled');
      busy = false;
    }
  };
  button.classList.add('busy');
  return button;
}
function setupField(o, id, label, help) {
  const input = el('input', { id, type: 'email', autocomplete: 'email', required: true });
  const { note, report } = feedback(input, o, help);
  const save = busyButton('Save email', 'Saving...', async () => {
    const value = input.value.trim();
    if (!emailIsValid(value)) { report('Enter a valid email, such as name@example.com.'); input.focus(); return; }
    report();
    await optionChange(o, () => { opts.email = value; });
  });
  const clear = el('button', { type: 'button', textContent: 'Clear email', onclick: async () => {
    const previous = opts.email;
    const cleared = await optionChange(o, () => { opts.email = ''; });
    if (cleared) {
      report();
      input.value = '';
      input.focus();
      undo('Email cleared.', () => optionChange(o, () => { opts.email = previous; }));
    }
  } });
  const form = el('form', { noValidate: true, onsubmit: (e) => { e.preventDefault(); save.run(); } },
    label, ...(help ? [help] : []), input, note, el('div', { className: 'actions' }, save, clear));
  renders.push(() => {
    clear.hidden = !opts.email;
    save.classList.toggle('primary', needsSetup());
    if (document.activeElement !== input && note.hidden) input.value = opts.email;
  });
  return form;
}

function field(o) {
  const meta = optionMeta(o), id = `opt-${o.key}`;
  const label = el('label', { htmlFor: id, textContent: optionLabel(o) });
  const range = o.type === 'number' && !/\d/.test(meta.help??'') && o.min !== undefined && o.max !== undefined
    ? `Range: ${o.min}–${o.max}${meta.unit ? ` ${meta.unit}` : ''}.` : '';
  const emailHelp = m.id === 'open-access' && o.key === 'email' ? "Sent to Unpaywall with the paper's DOI." : '';
  const helpText = [meta.help ?? emailHelp, range].filter(Boolean).join(' ');
  const help = helpText ? el('p', { className: 'help', id: `help-${o.key}`, textContent: helpText }) : undefined;
  const wrapper = el('div', { className: 'field' });
  wrapper.dataset.key = o.key;
  if (m.id === 'open-access' && o.key === 'email') {
    wrapper.append(setupField(o, id, label, help));
    return wrapper;
  }
  if (o.type === 'list') {
    if (meta.site || (m.id === 'adblock' && o.key === 'popupPairs')) {
      wrapper.append(...listField(o, id, label, help));
      return wrapper;
    }
    const input = el('textarea', { id, rows: 3 });
    const note = typed(o, input, help, () => input.value.split('\n').map(value => value.trim()).filter(Boolean),
      value => { input.value = value.join('\n'); });
    wrapper.append(el('div', { className: 'opt column' }, label, ...(help ? [help] : []), input, note), optionEntries(o, input));
    return wrapper;
  }
  if (o.type === 'bool') {
    const { input, extra } = bool(o);
    input.id = id;
    if (help) input.setAttribute('aria-describedby', help.id);
    wrapper.append(el('label', { className: 'opt' }, el('span', { textContent: optionLabel(o) }), input));
    if (help) wrapper.append(help);
    if (extra) wrapper.append(extra);
    return wrapper;
  }
  let input, note, control, layout = 'opt column';
  if (o.type === 'select') {
    const labels = { listed: 'Only sites I choose', all: 'All sites', browser: 'Browser language', sans: 'Sans serif', none: 'None' };
    input = el('select', { id, onchange: () => {
      const selected = o.choices[input.selectedIndex];
      optionChange(o, () => { opts[o.key] = selected; });
    } }, ...o.choices.map((value, index) => {
      const copy = String(value);
      return el('option', { value: copy, textContent: meta.choices?.[index] ?? labels[copy] ?? copy.charAt(0).toUpperCase() + copy.slice(1) });
    }));
    renders.push(() => { input.selectedIndex = o.choices.indexOf(opts[o.key]); });
    if (help) input.setAttribute('aria-describedby', help.id);
  } else if (o.type === 'number') {
    layout = 'opt';
    input = el('input', { id, type: 'number', required: true, min: o.min ?? '', max: o.max ?? '', step: o.step ?? 'any' });
    note = typed(o, input, help, () => input.valueAsNumber, (value) => { input.value = value; });
    control = el('div', { className: 'value' }, input, ...(meta.unit ? [el('span', { textContent: meta.unit })] : []));
  } else {
    input = meta.textarea || (m.id === 'chatgpt-search' && o.key === 'custom')
      ? el('textarea', { id, rows: 3 })
      : el('input', { id, type: meta.password ? 'password' : 'text', autocomplete: meta.password ? 'off' : '' });
    note = typed(o, input, help, () => input.value, (value) => { input.value = value; });
  }
  wrapper.append(el('div', { className: layout }, label, control ?? input));
  if (help) wrapper.append(help);
  if (note) wrapper.append(note);
  return wrapper;
}

function searchable(entries, groups, advanced) {
  const query = el('input', { type: 'search', placeholder: 'Find a setting', ariaLabel: 'Find a setting', autocomplete: 'off' });
  const changed = el('input', { type: 'checkbox' });
  const count = el('p', { id: 'count', role: 'status', className: 'dim' });
  let filtering = false, wasOpen = false;
  const filter = () => {
    const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const active = terms.length > 0 || changed.checked;
    if (active && !filtering) wasOpen = advanced.open;
    if (!active && filtering) advanced.open = wasOpen;
    filtering = active;
    let shown = 0;
    for (const { o, row, index } of entries) {
      const same = changed.checked && JSON.stringify(opts[o.key]) === JSON.stringify(o.default);
      const applicable = m.id !== 'dark' || o.key !== 'sites' || opts.scope !== 'all';
      row.hidden = !applicable || same || !terms.every(term => index.includes(term));
      if (!row.hidden) shown++;
    }
    for (const group of groups) group.hidden = !Array.from(group.querySelectorAll('.field')).some(row => !row.hidden);
    advanced.hidden = !Array.from(advanced.querySelectorAll('.group')).some(group => !group.hidden);
    if (active && !advanced.hidden) advanced.open = true;
    count.textContent = !active ? '' : shown ? `${shown} matching settings` : 'No matching settings';
  };
  query.oninput = changed.onchange = filter;
  renders.push(filter);
  return el('div', {}, el('div', { className: 'find' }, query, el('label', {}, changed, 'Changed only')), count);
}
function buildSettings() {
  const options = (m.options ?? []).filter(o => m.id !== 'open-access' || o.key !== 'email');
  const advanced = el('details', { id: 'advanced' }, el('summary', { textContent: 'Advanced' }));
  const groups = new Map();
  const entries = options.map(o => {
    const meta = optionMeta(o);
    const key = `${Boolean(meta.advanced)}:${meta.group ?? ''}`;
    if (!groups.has(key)) {
      const group = el('div', { className: 'group' });
      if (meta.group) group.append(el('h2', { textContent: meta.group }));
      groups.set(key, group);
      (meta.advanced ? advanced : $('opts')).append(group);
    }
    const row = field(o);
    groups.get(key).append(row);
    const index = [optionLabel(o), o.label, meta.help, meta.group, ...(meta.choices ?? []), ...(o.choices ?? [])].join(' ').toLowerCase();
    return { o, row, index };
  });
  for(const group of groups.values()){
    if(group.querySelector('h2')?.textContent==='Advanced') group.querySelector('h2').remove();
  }
  if (advanced.querySelector('.group')) $('opts').append(advanced);
  if (entries.length > 12) $('opts').prepend(searchable(entries, [...groups.values()], advanced));
  else if (m.id === 'dark') {
    const sites = entries.find(({ o }) => o.key === 'sites');
    if (sites) renders.push(() => { sites.row.hidden = opts.scope === 'all'; });
  }
  $('opts').hidden = !entries.length;
}

const pageCommands = new Set(['bionic:page', 'bionic:site', 'lookup:page', 'lookup:selection', 'low-key:toggle', 'reader:open', 'skip-silence:toggle']);
function buildCommands() {
  const commands = m.commands ?? [];
  $('cmds').hidden = !commands.length;
  for (const [i, c] of commands.entries()) {
    const id = `${m.id}:${c.name}`;
    const label = ui.commands?.[c.name] ?? c.label;
    const button = busyButton(label, 'Working...', async () => {
      if (await attempt(() => send({ t: 'command', d: { id, tab } }))) window.close();
    });
    button.type = 'button';
    button.onclick = button.run;
    button.dataset.command = c.name;
    if (!i) button.classList.add('primary');
    const reason = el('p', { className: 'dim', id: `why-${c.name}`, hidden: true });
    button.setAttribute('aria-describedby', reason.id);
    renders.push(() => {
      const support = ui.commandSupport?.[c.name];
      const unsupported = support
        ? !support(tab)
        : pageCommands.has(id) && (!host || /^(chromewebstore\.google\.com|microsoftedge\.microsoft\.com)$/.test(host));
      button.disabled = !isOn(state) || needsSetup() || unsupported;
      reason.hidden = !unsupported;
      reason.textContent = m.id === 'reader' ? 'Open an article to use this.' : 'Open a supported website to use this.';
    });
    $('cmds').append(button, reason);
  }
}
function build() {
  document.title = $('name').textContent = m.name;
  $('desc').textContent = ui.description ?? m.description;
  const icon = chrome.runtime.getManifest().icons?.[48];
  if (icon) { $('icon').src = `/${icon}`; $('icon').hidden = false; }
  if (ui.accent) {
    document.documentElement.style.setProperty('--accent-light', ui.accent[0]);
    document.documentElement.style.setProperty('--accent-dark', ui.accent[1]);
  }
  const email = m.id === 'open-access' && m.options.find(o => o.key === 'email');
  if (email) { $('setup').append(field(email)); $('setup').hidden = false; }
  $('on').setAttribute('aria-label', m.name);
  $('on').onchange = (e) => { const on = e.target.checked; change(() => { state.on = on; }, 0, Boolean(m.scripts?.length)); };
  renders.push(() => {
    const setup = needsSetup(), on = isOn(state);
    $('scope').textContent = typeof ui.scope === 'function' ? ui.scope({ state, opts, tab, host }) : ui.scope ?? 'On all sites';
    $('on').checked = on && !setup;
    $('on').disabled = !loaded || setup;
    $('on').parentElement.hidden = setup;
    $('on-text').textContent = on ? 'On' : 'Off';
    $('mode').textContent = setup ? 'Setup needed. Add an email to check for free copies.'
      : !on ? 'Off. Changes apply when you turn it on.' : email ? 'Ready' : '';
  });
  buildCommands();
  buildSettings();
  const remove = async (value, index) => {
    if (await change(() => { state.off = (state.off ?? []).filter(h => h !== value); }, 0, Boolean(host && coveringSite({ off: [value] }, host)))) {
      undo(`Removed ${value} from excluded sites.`, () => change(() => {
        const off = state.off ?? [];
        if (!off.includes(value)) off.splice(index, 0, value);
        state.off = off;
      }, 0, Boolean(host && coveringSite({ off: [value] }, host))));
    }
  };
  $('excluded').append(el('h2', { textContent: 'Excluded sites' }), entryList(() => state.off ?? [], remove, $('site')));
  renders.push(() => { $('excluded').hidden = !state.off?.length; });
}

async function buildSite() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { const url = new URL(tab?.url); if (/^https?:$/.test(url.protocol)) host = url.hostname; } catch {}
  if (!host) return;
  if (['tabs','chatgpt-search'].includes(m.id)) return;
  $('here').hidden = false;
  $('site').onchange = (e) => {
    const on = e.target.checked;
    // An inherited exclusion is removed at the host that actually owns it.
    change(() => {
      state.off = on ? (state.off ?? []).filter(h => !coveringSite({ off: [h] }, host))
        : [...(state.off ?? []), siteOf(host)];
    }, 0, true);
  };
  $('reload').onclick = () => attempt(async () => { await chrome.tabs.reload(tab.id); window.close(); });
  renders.push(() => {
    const off = coveringSite(state, host);
    $('host').textContent = `On for ${off ?? siteOf(host)}`;
    $('site-text').textContent = off ? 'Off' : 'On';
    $('site').checked = !off;
    $('site').disabled = !isOn(state) || needsSetup();
  });
}

build();
enhance({m,el,$,renders,change,send,attempt,get:()=>({opts,state,tab,host})});
await attempt(async () => {
  const [pending] = await Promise.all([read(), buildSite()]);
  render();
  store.onChanged.addListener((changes) => {
    if (changes.state || changes[KEY]) refresh().catch(error => say(error.message));
  });
  for (const event of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) event.addListener(render);
  if (pending) await send({ t: 'sync' });
});
if (host && m.scripts) try {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, args: [`edgekit:${m.id}`],
    func: (name) => performance.getEntriesByName(name, 'measure').map(entry => entry.duration),
  });
  if (result.length) {
    $('ms').textContent = `Used ${result.reduce((a, b) => a + b, 0).toFixed(1)} ms on this page`;
    $('ms').hidden = false;
  }
} catch { /* Timing is optional, including on restricted pages. */ }
