// Helpers for isolated-world content scripts.
import { coveringSite } from './settings.js';
/** Run a module with its resolved options and record its own synchronous cost as a performance measure. */
export async function run(id, fn) {
  const key = `o:${id}`, framed = window !== top;
  const all = await chrome.storage.local.get(framed ? [key, 'state'] : key);
  // The browser excludes frames by their own address; a site that is switched off means its embedded frames too.
  if (framed && all.state?.off?.length && coveringSite(all.state, topHost())) return;
  timed(id, () => fn(all[key] ?? {}));
}
function topHost() {
  try { return new URL([...location.ancestorOrigins].at(-1)).hostname; } catch { return ''; }
}
export function timed(id, fn) {
  const start = performance.now();
  try { return fn(); } finally { performance.measure(`edgekit:${id}`, { start, end: performance.now() }); }
}
/** Call a handler in this module's background.js. Resolves to { ok, value } or { ok, error }; rejects when the extension was updated under this page. */
export const ask = async (id, type, data) => chrome.runtime.sendMessage({ m: id, t: type, d: data });
