// Run by hand: `node scripts/build-rules.mjs [--from DIR]`. Downloads the filter lists, compiles them
// (see adblock-compiler.mjs), loads every rule and selector into Chromium to prove it is accepted, and
// writes the committed files in src/modules/adblock. `--from DIR` reuses lists already downloaded there.
import { chromium } from 'playwright';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile, parseCosmetic, preprocess, STANDINS } from './adblock-compiler.mjs';
import { addCosmetic, buildScriptlets, parseExtended } from './ubo-extended.mjs';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/modules/adblock');
const from = process.argv.includes('--from') ? process.argv[process.argv.indexOf('--from') + 1] : null;

const easy = (f) => [`https://easylist.to/easylist/${f}`, `https://easylist-downloads.adblockplus.org/${f}`];
const ubo = (f) => [`https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/${f}`, `https://ublockorigin.github.io/uAssets/filters/${f}`, `https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssets@master/filters/${f}`];
// `gate` names the option that switches the list on; lists sharing one may be de-duplicated against each other.
const LISTS = [
  { id: 'easylist', gate: 'ads', file: 'easylist.txt', urls: easy },
  { id: 'easyprivacy', gate: 'trackers', file: 'easyprivacy.txt', urls: easy },
  { id: 'ublock-filters', gate: 'ads', file: 'filters.txt', urls: ubo, trusted: true },
  { id: 'ublock-privacy', gate: 'trackers', file: 'privacy.txt', urls: ubo, trusted: true },
  { id: 'ublock-unbreak', gate: 'base', file: 'unbreak.txt', urls: ubo, trusted: true },
  { id: 'ublock-quick-fixes', gate: 'ads', file: 'quick-fixes.txt', urls: ubo, trusted: true },
  { id: 'ublock-lite', gate: 'ads', file: 'ubol-filters.txt', urls: ubo, trusted: true },
  { id: 'badware', gate: 'badware', file: 'badware.txt', urls: ubo, trusted: true },
];
// Well-known click and campaign identifiers, stripped from page addresses on top of the lists' own rules.
const PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name', 'utm_reader', 'utm_social', 'utm_brand', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'twclid', 'ttclid', 'yclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'mkt_tok', 'vero_id', 'oly_anon_id', 'oly_enc_id', 'rb_clickid', '_openstat', 'wickedid', 'li_fat_id', 'irclickid'];

async function get(file, urls) {
  if (from) return readFile(path.join(from, path.basename(file)), 'utf8');
  for (const url of urls(file)) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90_000) });
      if (r.ok) return await r.text();
      console.warn(`${r.status} ${url}`);
    } catch (e) { console.warn(`${e.message} ${url}`); }
  }
  throw new Error(`cannot download ${file}`);
}

async function load({ file, urls, ...list }) {
  const text = await get(file, urls), includes = new Map();
  const fetchIncludes = async (t) => {
    for (const [, name] of t.matchAll(/^!#include +(\S+)\s*$/gm)) {
      if (includes.has(name) || !/^[\w-]+\.txt$/.test(name)) continue;
      includes.set(name, await get(name, urls));
      await fetchIncludes(includes.get(name));
    }
  };
  await fetchIncludes(text);
  const version = /^! (?:Version|Last modified): (?!%)(.+)$/m.exec(text)?.[1].trim();
  return { ...list, version, lines: preprocess(text, (name) => includes.get(name) ?? '') };
}

/** A minimal extension whose worker and page do the checking. */
async function browser() {
  const dir = await mkdtemp(path.join(tmpdir(), 'edgekit-rules-')), ext = path.join(dir, 'ext');
  await mkdir(ext, { recursive: true });
  await writeFile(path.join(ext, 'sw.js'), '');
  await writeFile(path.join(ext, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'rules check', version: '1', permissions: ['declarativeNetRequest'], host_permissions: ['<all_urls>'], background: { service_worker: 'sw.js' } }));
  const ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  const page = await ctx.newPage();
  return { sw, page, close: async () => { await ctx.close(); await rm(dir, { recursive: true, force: true }); } };
}

/** → the selectors Chromium parses as exactly one style rule that does not swallow what follows it. */
const validSelectors = (page, selectors) => page.evaluate((all) => all.filter((s) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`${s}{display:none}\n.zz{color:red}`);
  const r = sheet.cssRules;
  return r.length === 2 && r[0] instanceof CSSStyleRule && r[0].style.length === 1 && r[1].selectorText === '.zz';
}), selectors);

/** → the JSON of each `[selector, declarations]` pair that makes exactly one closed style rule. */
const validStyles = (page, pairs) => page.evaluate((all) => all.filter(([sel, style]) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`${sel}{${style}}\n.zz{color:red}`);
  const r = sheet.cssRules;
  return r.length === 2 && r[0] instanceof CSSStyleRule && r[0].style.length > 0 && r[1].selectorText === '.zz';
}).map((p) => JSON.stringify(p)), pairs);

/** → { index: error } for the rules Chromium refuses. */
const badRules = (sw, rules) => sw.evaluate(async (rules) => {
  const dnr = chrome.declarativeNetRequest, bad = {};
  const attempt = async (items) => {
    if (!items.length) return;
    try {
      await dnr.updateSessionRules({ addRules: items.map(([i, r]) => ({ ...r, id: i + 1 })) });
      await dnr.updateSessionRules({ removeRuleIds: items.map(([i]) => i + 1) });
    } catch (e) {
      if (items.length === 1) bad[items[0][0]] = e.message;
      else { await attempt(items.slice(0, items.length >> 1)); await attempt(items.slice(items.length >> 1)); }
    }
  };
  const ok = [];
  for (const [i, r] of rules.entries()) {
    const c = r.condition;
    if (c.regexFilter) {
      const s = await dnr.isRegexSupported({ regex: c.regexFilter, isCaseSensitive: !!c.isUrlFilterCaseSensitive });
      if (!s.isSupported) { bad[i] = `regex: ${s.reason}`; continue; }
    }
    ok.push([i, r]);
  }
  for (let i = 0; i < ok.length; i += 500) await attempt(ok.slice(i, i + 500));
  return bad;
}, rules);

const lines = (rules) => `[\n${rules.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;
const sheet = (selectors, note) => {
  let css = `/* Generated by scripts/build-rules.mjs from the lists named in LICENSES.md. ${note} */\n`;
  for (let i = 0; i < selectors.length; i += 100) css += `${selectors.slice(i, i + 100).join(',\n')}{display:none!important}\n`;
  return css;
};

const lists = await Promise.all(LISTS.map(load));
const b = await browser();
try {
  const selectors = [...new Set(lists.flatMap((l) => l.lines.map(parseCosmetic)).filter((c) => c?.selector).map((c) => c.selector))];
  const valid = new Set(await validSelectors(b.page, selectors));
  const { rulesets, params, cosmetic, popups, stats } = compile(lists, { extraParams: PARAMS, validSelector: (s) => valid.has(s) });

  const { found, rejected: extendedRejected } = parseExtended(lists);
  // Style declarations are checked like selectors: Chromium must parse them as one rule that stays closed.
  const styles = found.filter((f) => Array.isArray(f.cosmetic?.entry));
  const okStyle = new Set(await validStyles(b.page, styles.map((f) => f.cosmetic.entry)));
  const usable = found.filter((f) => !Array.isArray(f.cosmetic?.entry) || okStyle.has(JSON.stringify(f.cosmetic.entry)));
  const extended = addCosmetic(cosmetic.specific, usable.flatMap((f) => (f.cosmetic ? [f.cosmetic] : [])));
  const scriptlets = await buildScriptlets(usable.flatMap((f) => (f.scriptlet ? [f.scriptlet] : [])));
  // What the second pass took over is no longer "skipped".
  for (const { list, reason } of usable) if (!--stats[list].skipped[reason]) delete stats[list].skipped[reason];

  const rejected = {};
  const all = { ...rulesets, params };
  for (const [id, rules] of Object.entries(all)) {
    const bad = await badRules(b.sw, rules);
    for (const [i, error] of Object.entries(bad)) (rejected[id] ??= []).push({ error, pattern: rules[i].condition.regexFilter ?? rules[i].condition.urlFilter });
    all[id] = rules.filter((_, i) => !(i in bad)).map((r, i) => ({ ...r, id: i + 1 }));
  }

  const counts = Object.fromEntries(Object.entries(all).map(([id, r]) => [id, r.length]));
  const total = Object.values(counts).reduce((a, b) => a + b);
  const regex = Object.values(all).flat().filter((r) => r.condition.regexFilter).length;
  if (total + 1 > 30_000) throw new Error(`${total} rules exceed the guaranteed 30,000 (with the GPC rule)`);
  if (regex > 1000) throw new Error(`${regex} regex rules exceed 1,000`);

  await mkdir(path.join(out, 'rules'), { recursive: true });
  await mkdir(path.join(out, 'static'), { recursive: true });
  for (const [id, rules] of Object.entries(all)) await writeFile(path.join(out, 'rules', `${id}.json`), lines(rules));
  await writeFile(path.join(out, 'generic.css'), sheet(cosmetic.generic, 'Hidden on every page.'));
  await writeFile(path.join(out, 'generic-some.css'), sheet(cosmetic.partial, 'Not injected on the sites that except one of them.'));
  await writeFile(path.join(out, 'hosts.json'), `${JSON.stringify({ genericExclude: cosmetic.genericExclude, partialExclude: cosmetic.partialExclude })}\n`);
  await writeFile(path.join(out, 'static', 'cosmetic.json'), `${JSON.stringify(cosmetic.specific)}\n`);

  await writeFile(path.join(out, 'static', 'popups.json'), `${JSON.stringify(popups)}\n`);

  // Only the stand-ins that some rule redirects to are shipped.
  const standins = [...new Set(Object.values(all).flat().map((r) => r.action.redirect?.extensionPath).filter(Boolean))].map((p) => path.basename(p)).sort();
  const dir = path.join(out, '..', STANDINS.replace('/modules/', ''));
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const f of standins) await copyFile(path.join(out, 'vendor/ublock/src/web_accessible_resources', f), path.join(dir, f));

  for (const [world, code] of Object.entries(scriptlets.files)) await writeFile(path.join(out, 'static', `scriptlets-${world}.js`), code);
  await writeFile(path.join(out, 'static', 'scriptlets.json'), `${JSON.stringify(scriptlets.hosts)}\n`);

  const report = {
    built: new Date().toISOString().slice(0, 10),
    versions: Object.fromEntries(lists.map((l) => [l.id, l.version ?? null])),
    rules: { ...counts, total, regex },
    cosmetic: {
      generic: cosmetic.generic.length, genericWithExceptions: cosmetic.partial.length, genericDroppedAsSlow: cosmetic.droppedGeneric,
      siteSelectors: cosmetic.specific.s.length, sites: Object.keys(cosmetic.specific.h).length,
      genericExcludedHosts: cosmetic.genericExclude.length, partialExcludedHosts: cosmetic.partialExclude.length,
    },
    scriptlets: { ...scriptlets.stats, hosts: Object.fromEntries(Object.entries(scriptlets.hosts).map(([w, h]) => [w, h.length])), bytes: Object.fromEntries(Object.entries(scriptlets.files).map(([w, c]) => [w, c.length])) },
    popups: Object.fromEntries(Object.entries(popups).map(([gate, p]) => [gate, { block: p.block.hosts.length + p.block.rest.length, allow: p.allow.hosts.length + p.allow.rest.length }])),
    standins,
    styleAndProcedural: { ...extended, rejected: extendedRejected },
    rejectedByChromium: rejected,
    lists: stats,
  };
  await writeFile(path.join(out, 'build-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(report.rules, report.cosmetic, report.scriptlets, report.styleAndProcedural, report.popups, standins.length, 'stand-ins');
  console.log('rejected by Chromium:', Object.fromEntries(Object.entries(rejected).map(([k, v]) => [k, v.length])), `selectors rejected: ${selectors.length - valid.size}`);
} finally {
  await b.close();
}
