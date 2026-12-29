// Separate from the core's site-off rules (1..1000). Keep direct visits usable.
export const PERSONAL_BASE = 8001;

function domains(lines) {
  const names = new Set();
  for (const line of lines) {
    // Only bare domains, never silently expand a path, port or wildcard into a whole domain.
    if (typeof line !== 'string' || !/^[\p{L}\p{M}\p{N}.-]+$/u.test(line)) continue;
    try {
      const name = new URL('https://' + line).hostname.replace(/\.$/, '');
      if (name.length <= 253 && name.includes('.') && !/^\d+(\.\d+){3}$/.test(name)
          && name.split('.').every(label => /^[a-z0-9-]{1,63}$/.test(label) && !label.startsWith('-') && !label.endsWith('-')))
        names.add(name);
    } catch { /* Invalid IDN. Keep processing the other entries. */ }
    if (names.size === 500) break;
  }
  return [...names];
}

// A destination is not trusted on its own. Redirects must match another explicit pair.
export function popupPairs(lines) {
  const pairs = new Set();
  if (!Array.isArray(lines)) return pairs;
  for (const line of lines) {
    if (typeof line !== 'string') continue;
    const parts = line.split('>');
    if (parts.length !== 2) continue;
    const [from, to] = parts.map(part => domains([part.trim()])[0]);
    if (from && to) pairs.add(from + '>' + to);
    if (pairs.size === 500) break;
  }
  return pairs;
}

export function personalRules({ on, options }) {
  if (!on) return [];
  const requestDomains = domains(options.blockEmbedded ?? []);
  const initiatorDomains = domains(options.quietSites ?? []);
  // Above packaged exceptions (41 or lower), below the core's site switch (1e6).
  const block = condition => ({ priority: 100, action: { type: 'block' }, condition: { domainType: 'thirdParty', ...condition } });
  const rules = [];
  if (requestDomains.length) rules.push(block({ requestDomains, excludedResourceTypes: ['main_frame'] }));
  if (initiatorDomains.length) rules.push(block({ initiatorDomains, resourceTypes: ['script', 'sub_frame', 'ping'] }));
  return rules;
}
