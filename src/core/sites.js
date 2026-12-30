// A list of sites typed by the owner, and the match patterns for it. Unit-tested in Node.
export const hostOf = (typed) => {
  try {
    // "*.example.com" is the usual way to write a whole site elsewhere.
    const s = String(typed).trim().replace(/^\*:\/\//, '').replace(/^([a-z][a-z0-9+.-]*:\/\/)?(?:\*?\.)+/i, '$1'), u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\.(?=.+\.)/, '');
    return /^https?:$/.test(u.protocol) && /^(\[[\da-f:.]+\]|[a-z\d_-]+(\.[a-z\d_-]+)*)$/.test(host) ? host : '';
  } catch { return ''; }
};
export const within = (host, list) => list.some((h) => host === h || host.endsWith(`.${h}`));
export const patterns = (h) => [`*://${h}/*`, ...(/^[\d.]+$|^\[|^localhost$/.test(h) ? [] : [`*://*.${h}/*`])];
/** Sites to act on: listed, valid, and not switched off in the popup. */
export const activeHosts = (sites, offHosts = []) => [...new Set((sites ?? []).map(hostOf))].filter((h) => h && !within(h, offHosts));
/** Add the host, or remove every entry that covers it. `changed` is what open tabs need updating for. */
export function toggleSite(sites, host) {
  const covering = (sites ?? []).filter((s) => { const h = hostOf(s); return h && within(host, [h]); });
  return covering.length
    ? { on: false, sites: sites.filter((s) => !covering.includes(s)), changed: covering.map(hostOf) }
    : { on: true, sites: [...(sites ?? []), host], changed: [host] };
}
