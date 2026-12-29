// Whether a new tab is a listed ad pop-up. Pure, so it is unit-testable.
const under = (host, names) => names.some((n) => host === n || host.endsWith(`.${n}`));
// The last two labels, or three below endings such as co.uk: enough to tell "the same site" for closing a pop-up.
const site = (host) => host.split('.').slice(/\.(?:ac|co|com|edu|gov|net|or|org)\.[a-z]{2}$/.test(host) ? -3 : -2).join('.');

function matches({ hosts, rest }, url, host, from) {
  if (hosts.has(host) || host.split('.').some((_, i, l) => i && hosts.has(l.slice(i).join('.')))) return true;
  return rest.some((p) => (!p.host || under(host, [p.host]))
    && (!p.from || under(from, p.from)) && !(p.notFrom && under(from, p.notFrom))
    && (!p.party || (site(host) === site(from)) === (p.party === 1))
    && (p.re === undefined || (p.test ??= new RegExp(p.re, 'i')).test(url)));
}

/** The lists as shipped → ready for `isPopupAd`. */
export const prepare = (data) => Object.fromEntries(Object.entries(data).map(([gate, g]) => [gate, Object.fromEntries(['block', 'allow'].map((k) => [k, { hosts: new Set(g[k].hosts), rest: g[k].rest }]))]));

/** `gates`: the options that are on. `from`: the host of the page that opened the tab. */
export function isPopupAd(data, gates, url, from) {
  const { hostname, protocol } = new URL(url), host = hostname.replace(/\.$/, '');
  if (!/^https?:$/.test(protocol)) return false;
  // Exceptions count whichever list they are in.
  return gates.some((g) => data[g] && matches(data[g].block, url, host, from)) && !Object.values(data).some((g) => matches(g.allow, url, host, from));
}
