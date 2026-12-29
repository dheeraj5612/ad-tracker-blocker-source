// Which site-specific selectors apply to a host. Pure, so it is unit-testable.

/** `a.b.com` → the host and its parents, plus the `name.*` forms that stand for any top-level domain. */
export function keysFor(host) {
  const labels = host.split('.'), keys = [];
  for (let i = 0; i < labels.length; i++) {
    keys.push(labels.slice(i).join('.'));
    for (const suffix of [1, 2]) if (labels.length - suffix > i) keys.push(`${labels.slice(i, -suffix).join('.')}.*`);
  }
  return keys;
}

/**
 * data: { s: entries, h: {key: [i]} apply, x: {key: [i]} except, off: [key] } → { css, procedural }.
 * An entry is a selector to hide, a `[selector, declarations]` pair, or a procedural filter object.
 */
export function cosmeticFor(data, host) {
  const keys = keysFor(host);
  if (keys.some((k) => data.off.includes(k))) return { css: '', procedural: [] };
  const apply = new Set(), except = new Set();
  for (const k of keys) {
    if (Object.hasOwn(data.h, k)) for (const i of data.h[k]) apply.add(i);
    if (Object.hasOwn(data.x, k)) for (const i of data.x[k]) except.add(i);
  }
  const selectors = [], styled = [], procedural = [];
  for (const i of apply) {
    if (except.has(i)) continue;
    const e = data.s[i];
    if (typeof e === 'string') selectors.push(e);
    else if (Array.isArray(e)) styled.push(`${e[0]}{${e[1]}}\n`);
    else procedural.push(e);
  }
  let css = styled.join('');
  for (let i = 0; i < selectors.length; i += 100) css += `${selectors.slice(i, i + 100).join(',\n')}{display:none!important}\n`;
  return { css, procedural };
}

/** Host-only results derived from the immutable bundled rules. Avoid caching
 * unbounded CSS, long hostnames or oversized procedural lists. */
export function hostCache(data, limit = 32) {
  const recent = new Map();
  return host => {
    let result = recent.get(host);
    if (result) recent.delete(host);
    else result = cosmeticFor(data, host);
    if (host.length <= 255 && result.css.length <= 8192 && result.procedural.length <= 64) {
      if (recent.size >= limit) recent.delete(recent.keys().next().value);
      recent.set(host, result);
    }
    return result;
  };
}
