// Which site a listed scriptlet covers. Pure, so it is unit-testable.

/** `a.b.com` with `b.com` or `b.*` listed → 'b.com', the name to register. */
export function covering(listed, host) {
  const labels = host.split('.');
  for (let i = 0; i < labels.length; i++) {
    const site = labels.slice(i).join('.');
    if (listed.has(site)) return site;
    for (const suffix of [1, 2]) if (labels.length - suffix > i && listed.has(`${labels.slice(i, -suffix).join('.')}.*`)) return site;
  }
  return null;
}

/** Visited listed names, oldest first, capped. */
export const remember = (seen, name, cap = 300) => [...seen.filter((n) => n !== name), name].slice(-cap);
