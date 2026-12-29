// Pure settings logic: no chrome.* calls, so it is unit-testable in Node.
/** Marks saved settings the browser has not been brought in line with yet. Written with the change, removed after a complete sync. */
export const PENDING = 'core:pending';

export const defaults = (m) => Object.fromEntries((m.options ?? []).map((o) => [o.key, o.default]));
const VALID = { bool: (v) => typeof v === 'boolean', number: Number.isFinite, text: (v) => typeof v === 'string', list: Array.isArray };
/** Saved values over defaults. A value that no longer fits its option (an update changed the type or the choices) becomes the default. */
export function resolveOptions(m, saved) {
  const out = { ...defaults(m), ...saved };
  for (const o of m.options ?? []) {
    if (o.type === 'select' && o.choices) out[o.key] = o.choices.find((c) => String(c) === String(out[o.key])) ?? o.default;
    else if (VALID[o.type] && !VALID[o.type](out[o.key])) out[o.key] = o.default;
  }
  return out;
}
/** An installed extension is on until its own switch is turned off. */
export const isOn = (state) => state.on !== false;

/** `when` is an option key, `!key`, or `key=value`. */
export function matchesWhen(when, opts) {
  if (!when) return true;
  const eq = when.indexOf('=');
  if (eq > 0) return String(opts[when.slice(0, eq)]) === when.slice(eq + 1);
  return when[0] === '!' ? !opts[when.slice(1)] : !!opts[when];
}

const isIp = (h) => /^\[|^(\d+\.){3}\d+$/.test(h);
const hostPatterns = (h) => [`*://${h}/*`, ...(isIp(h) ? [] : [`*://*.${h}/*`])];

/**
 * state: { on?: boolean, off?: string[] (sites where this extension does nothing, subdomains included) }
 * Returned as the browser spells them (punycode, lower case). Entries that are not host names are dropped: one bad pattern would fail every registration.
 */
export function disabledHosts(state) {
  const hosts = (Array.isArray(state.off) ? state.off : []).flatMap((h) => {
    try { return [new URL(`http://${h}`).hostname.replace(/\.$/, '')]; } catch { return []; }
  });
  return [...new Set(hosts)].filter((h) => h && !/[*%]/.test(h));
}

// Without "www." these would be a whole registry: www.gov.uk must not switch off every .gov.uk site.
const REGISTRY = /^([^.]+|(ac|co|com|edu|gob|gouv|gov|govt|go|id|info|ltd|me|mil|ne|net|nhs|nom|or|org|plc|police|sch|web)\.[a-z]{2})$/;
/** The entry to add to `state.off` for a page's host name. */
export function siteOf(hostname) {
  const host = hostname.replace(/\.$/, ''), bare = host.replace(/^www\./, '');
  return REGISTRY.test(bare) ? host : bare;
}
/** The disabled site that covers this host name, if any. */
export const coveringSite = (state, hostname) => {
  const host = hostname.replace(/\.$/, '');
  return disabledHosts(state).find((h) => host === h || (!isIp(h) && host.endsWith(`.${h}`)));
};

/** Everything the browser should inject for this state. Turned off means an empty list. */
export function computeScripts(m, state, saved) {
  if (!isOn(state)) return [];
  const opts = resolveOptions(m, saved), off = disabledHosts(state).flatMap(hostPatterns);
  return (m.scripts ?? []).flatMap((s, i) => {
    if (!matchesWhen(s.when, opts)) return [];
    const excludeMatches = [...(s.excludeMatches ?? []), ...off];
    return [{
      id: `${m.id}.${i}`, matches: s.matches,
      ...(excludeMatches.length && { excludeMatches }),
      ...(s.js && { js: [`modules/${m.id}/${s.js}`] }),
      ...(s.css && { css: [`modules/${m.id}/${s.css}`] }),
      runAt: s.runAt ?? 'document_idle', allFrames: !!s.allFrames, world: s.world ?? 'ISOLATED',
      ...(s.matchOriginAsFallback && { matchOriginAsFallback: true }),
      persistAcrossSessions: true,
    }];
  });
}

export function computeRulesets(m, state, saved) {
  const enable = [], disable = [], opts = resolveOptions(m, saved);
  for (const r of m.rulesets ?? []) (isOn(state) && matchesWhen(r.when, opts) ? enable : disable).push(`${m.id}.${r.id}`);
  return { enable, disable };
}
