import { popupPairs } from './personal.js';
// The settings as the worker needs them, read once and again after a change.
import { disabledHosts, isOn } from '../../core/settings.js';

let cached;
chrome.storage.onChanged.addListener((_, area) => { if (area === 'local') cached = undefined; });

/** → { on, off: [host], options, keepOpen } */
export const current = () => (cached ??= chrome.storage.local.get(['state', 'o:adblock']).then(({ state = {}, 'o:adblock': options = {} }) => ({ on: isOn(state), off: disabledHosts(state), options, keepOpen: popupPairs(options.popupPairs) })));

export const isOff = (off, url) => {
  if (!off.length) return false;
  let host;
  try { host = new URL(url).hostname.replace(/\.$/, ''); } catch { return false; }
  return off.some((h) => host === h || host.endsWith(`.${h}`));
};

/** Not on a site that is switched off, nor in a frame of one. */
export async function allowed({ tabId, frameId, url }) {
  const { on, off } = await current();
  if (!on || isOff(off, url)) return false;
  if (!off.length || !frameId) return true;
  const top = await chrome.webNavigation.getFrame({ tabId, frameId: 0 }).catch(() => null);
  return !isOff(off, top?.url ?? '');
}
