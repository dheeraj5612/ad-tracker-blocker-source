// Pure backup, preset and summary logic for the popup.
import { resolveOptions } from './settings.js';
import { t } from './i18n.js';

const FORMAT = 'extension-settings';
const hostList = (v) => [...new Set((Array.isArray(v) ? v : []).filter((s) => typeof s === 'string').map((s) => s.trim()).filter(Boolean))].slice(0, 500);

export function exportSettings(m, state, opts) {
  return JSON.stringify({ format: FORMAT, id: m.id, version: 1, options: resolveOptions(m, opts), off: hostList(state.off) }, null, 2);
}

/** Returns only known settings from a backup; throws a readable message otherwise. */
export function parseBackup(m, text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(t('errNotBackup', 'that file is not a settings backup')); }
  if (data?.format !== FORMAT || data.id !== m.id || data.version !== 1 || typeof data.options !== 'object' || !data.options) {
    throw new Error(t('errWrongBackup', 'that file is not a backup for this extension'));
  }
  const resolved = resolveOptions(m, data.options), options = {};
  for (const o of m.options ?? []) options[o.key] = o.type === 'list' ? hostList(resolved[o.key]) : resolved[o.key];
  return { options, off: hostList(data.off) };
}

/** Switch values for a preset. Lists and typed values are never touched. */
export function preset(m, name, exclude = []) {
  return Object.fromEntries((m.options ?? []).filter((o) => o.type === 'bool' && !exclude.includes(o.key))
    .map((o) => [o.key, name === 'all' ? true : o.default]));
}

export function summarize(m, opts) {
  const switches = (m.options ?? []).filter((o) => o.type === 'bool');
  return { on: switches.filter((o) => opts[o.key]).length, total: switches.length };
}
