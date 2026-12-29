import { PERSONAL_BASE } from './personal.js';
import hosts from './hosts.json' with { type: 'json' };

const WEB = ['http://*/*', 'https://*/*'];
const patterns = (list) => list.map((h) => (/^[\d.]+$/.test(h) ? `*://${h}/*` : `*://*.${h}/*`));
const ruleset = (id, when) => ({ id, path: `rules/${id}.json`, ...(when && { when }) });
const sheet = (css, exclude) => ({ matches: WEB, excludeMatches: patterns(exclude), css, when: 'cosmetic', runAt: 'document_start', allFrames: true });

export default {
  id: 'adblock', name: 'Ad & Tracker Blocker', description: 'Blocks ads, trackers, ad pop-ups and malware sites, hides leftover ad boxes and strips tracking codes. Uses the uBlock Origin lists.',
  replaces: ['uBlock Origin', 'uBlock Origin Lite', 'Ghostery', 'Privacy Badger', 'Protect My Choices'],
  options: [
    { key: 'ads', type: 'bool', label: 'Block ads', default: true },
    { key: 'trackers', type: 'bool', label: 'Block trackers', default: true },
    { key: 'popups', type: 'bool', label: 'Close ad pop-ups', default: true },
    { key: 'popupPairs', type: 'list', label: 'Keep pop-ups open for exact host pairs, one per line: portal.example > login.example (max 500). Network rules still apply.', default: [] },
    { key: 'badware', type: 'bool', label: 'Block sites known for malware and scams', default: true },
    { key: 'cosmetic', type: 'bool', label: 'Hide leftover ad boxes', default: true },
    { key: 'params', type: 'bool', label: 'Strip tracking parameters from addresses', default: true },
    { key: 'scriptlets', type: 'bool', label: 'Neutralise ad scripts on sites that need it', default: true },
    // Off by default: any header rule makes every request slower (docs/agent-notes.md).
    { key: 'gpc', type: 'bool', label: 'Send Global Privacy Control (makes pages a little slower)', default: false },
    { key: 'blockEmbedded', type: 'list', label: 'Block third-party requests to these domains, not direct visits (one domain per line, includes subdomains, max 500)', default: [] },
    { key: 'quietSites', type: 'list', label: 'Quiet sites: block third-party scripts, frames and pings requested by these domains (one per line, includes subdomains, max 500)', default: [] },
  ],
  ruleBase: PERSONAL_BASE,
  rulesets: [
    ruleset('easylist', 'ads'), ruleset('ublock-filters', 'ads'), ruleset('ublock-quick-fixes', 'ads'), ruleset('ublock-lite', 'ads'),
    ruleset('easyprivacy', 'trackers'), ruleset('ublock-privacy', 'trackers'),
    ruleset('badware', 'badware'), ruleset('ublock-unbreak'), ruleset('params', 'params'), ruleset('gpc', 'gpc'),
  ],
  scripts: [
    sheet('generic.css', hosts.genericExclude),
    sheet('generic-some.css', [...new Set([...hosts.genericExclude, ...hosts.partialExclude])]),
    { matches: WEB, js: 'gpc.js', when: 'gpc', world: 'MAIN', runAt: 'document_start', allFrames: true },
  ],
  injectables: ['procedural.js'],
  hosts: ['<all_urls>'],
  permissions: ['webNavigation'],
  // Addresses that change with every browser start, so that sites cannot use them to detect the extension.
  webAccessible: [{ resources: ['modules/adblock/static/standins/*'], matches: ['<all_urls>'], use_dynamic_url: true }],
};
