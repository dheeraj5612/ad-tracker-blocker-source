// The filters adblock-compiler.mjs cannot express: scriptlets, `:style()` and procedural selectors. They are
// parsed and compiled with uBlock Origin's own code (GPL-3.0, see src/modules/adblock/NOTICE.md).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { AstFilterParser } from '../src/modules/adblock/vendor/ublock/src/js/static-filtering-parser.js';
import * as scriptlets from '../src/modules/adblock/vendor/ublock/src/js/make-scriptlets.js';
import { builtinScriptlets } from '../src/modules/adblock/vendor/ublock/src/js/resources/scriptlets.js';
import { parseCosmetic } from './adblock-compiler.mjs';

const UBO = new URL('../src/modules/adblock/vendor/ublock/src/js/', import.meta.url);
const HANDLED = new Set(['scriptlet', ':style() filter', 'procedural selector', 'extended CSS / snippet syntax', 'CSS injection or brace syntax']);
// The brief leaves YouTube's page scripts to a separate extension.
const YOUTUBE = /(?:^|\.)(?:youtube\.(?:com|\*)|youtube-nocookie\.com|youtubekids\.com|youtu\.be|youtube\.googleapis\.com)$/;
// `name.*` included: a site is only registered once visited, when its real name is known.
const SITE = /^(?:[a-z0-9_-]+\.)*(?:[a-z0-9-]+|(?<=.)\*)$/;
/** scriptlet name or alias → the world it runs in */
const WORLD = new Map(builtinScriptlets.flatMap(({ name, aliases, world = 'MAIN' }) => [name, ...(aliases ?? [])].map((n) => [n, world])));
const worldOf = (token) => WORLD.get(token.endsWith('.js') ? token : `${token}.js`);

/** → null when nothing in a declaration block could load a resource or escape the block. */
export const unsafeStyle = (style) => (/url\s*\(|image-set|image\s*\(|[{}\\@<]|\/\*|:\/\//i.test(style) ? 'style that could load a resource' : null);

/**
 * → { found: [{ list, reason, scriptlet? | cosmetic? }], rejected: {reason: count} }.
 * `lists` are the preprocessed lists; only lists with `trusted` may use uBlock's trusted scriptlets.
 */
export function parseExtended(lists) {
  const found = [], rejected = {};
  const reject = (why) => { rejected[why] = (rejected[why] ?? 0) + 1; };
  for (const { id, lines, trusted } of lists) {
    const parser = new AstFilterParser({ trustedSource: !!trusted, nativeCssHas: true });
    for (const line of lines) {
      if (!line.includes('#')) continue;
      const reason = parseCosmetic(line)?.skip;
      if (!HANDLED.has(reason)) continue;
      parser.parse(line);
      if (!parser.isExtendedFilter() || parser.hasError()) { reject('uBlock parser rejects'); continue; }
      const include = [], exclude = [];
      let everywhere = !parser.hasOptions();
      if (!everywhere) {
        for (const { hn, not, bad } of parser.getExtFilterDomainIterator()) {
          if (bad) continue;
          if (hn === '*' && !not) everywhere = true;
          else (not ? exclude : include).push(hn);
        }
      }
      const exception = parser.isException();
      if (parser.isScriptletFilter()) {
        const args = parser.getScriptletArgs() ?? [];
        found.push({ list: id, reason, scriptlet: { args, include, exclude, exception, everywhere, trusted: !!trusted } });
        continue;
      }
      const compiled = parser.result.compiled;
      if (parser.isResponseheaderFilter() || !parser.isCosmeticFilter() || !compiled) { reject('not a cosmetic filter (HTML, header or snippet)'); continue; }
      let entry = compiled;
      if (compiled.startsWith('{')) {
        const { selector, tasks, action, cssable } = JSON.parse(compiled);
        if (action?.[0] === 'style' && unsafeStyle(action[1])) { reject(unsafeStyle(action[1])); continue; }
        entry = action?.[0] === 'style' && !tasks ? [selector, action[1]] : { selector, tasks, action, cssable };
      }
      found.push({ list: id, reason, cosmetic: { entry, include, exclude, exception } });
    }
  }
  return { found, rejected };
}

/**
 * Adds `:style()` and procedural filters to the per-host lookup of compileCosmetic:
 * `s` gains `[selector, declarations]` pairs and procedural objects.
 */
export function addCosmetic(specific, filters) {
  const index = new Map(specific.s.map((e, i) => [JSON.stringify(e), i]));
  const at = (e) => { const k = JSON.stringify(e); return index.get(k) ?? (index.set(k, specific.s.push(e) - 1), specific.s.length - 1); };
  const add = (map, host, i) => { const l = (Object.hasOwn(map, host) ? map[host] : (map[host] = [])); if (!l.includes(i)) l.push(i); };
  const stats = { style: 0, procedural: 0, generic: 0, exceptions: 0 };
  for (const { entry, include, exclude, exception } of filters.filter((f) => !f.exception)) {
    // Without a host it would have to run on every page.
    if (!include.length) { stats.generic++; continue; }
    const i = at(entry);
    for (const h of include) add(specific.h, h, i);
    for (const h of exclude) add(specific.x, h, i);
    stats[Array.isArray(entry) || typeof entry === 'string' ? 'style' : 'procedural']++;
  }
  for (const { entry, include } of filters.filter((f) => f.exception)) {
    const i = index.get(JSON.stringify(entry));
    if (i === undefined) continue;
    for (const h of include) add(specific.x, h, i);
    stats.exceptions++;
  }
  return stats;
}

/** A match pattern for `a.com` covers its subdomains, so `b.a.com` need not be listed with it. */
export function withoutCovered(hosts) {
  const all = new Set(hosts);
  return [...all].filter((h) => !h.split('.').some((_, i, l) => i && all.has(l.slice(i).join('.')))).sort();
}

/**
 * A document can get the same file twice: as a registered content script and, on a first visit, injected directly.
 * The first run answers an event that tells a second one to do nothing; it leaves nothing on `window`.
 */
const once = (name, code) => `if (document.dispatchEvent(new CustomEvent(${JSON.stringify(name)}, { cancelable: true }))) {
document.addEventListener(${JSON.stringify(name)}, (e) => e.preventDefault());
${code}}
`;

/** → { files: { main: code, isolated: code }, hosts: { MAIN: [host], ISOLATED: [host] }, stats } */
export async function buildScriptlets(filters) {
  scriptlets.resetAll();
  scriptlets.init(builtinScriptlets);
  const stats = { used: 0, noHost: 0, onlyUnmatchableHosts: 0, youtube: 0, exceptions: 0 };
  const byArgs = new Map();
  for (const { args, include, exclude, exception, everywhere, trusted } of filters) {
    const key = JSON.stringify(args);
    const d = byArgs.get(key) ?? byArgs.set(key, { args, trustedSource: false, matches: new Set(), excludeMatches: new Set(), filters: 0 }).get(key);
    d.trustedSource ||= trusted && !exception;
    if (exception) { for (const h of include) d.excludeMatches.add(h); stats.exceptions++; continue; }
    for (const h of exclude) d.excludeMatches.add(h);
    // A scriptlet for every site, or for regexes or ancestors, would mean putting it on every page.
    const hosts = include.filter((h) => SITE.test(h));
    const wanted = hosts.filter((h) => !YOUTUBE.test(h));
    if (!include.length || everywhere) stats.noHost++;
    else if (!hosts.length) stats[include.every((h) => YOUTUBE.test(h)) ? 'youtube' : 'onlyUnmatchableHosts']++;
    else if (!wanted.length) stats.youtube++;
    else { for (const h of wanted) d.matches.add(h); d.filters++; }
  }
  const log = console.log, refused = {}, sites = { MAIN: new Set(), ISOLATED: new Set() };
  let ok;
  console.log = (m) => { const k = /Can't find|not trusted/.exec(m)?.[0]; if (k) { ok = false; refused[k] = (refused[k] ?? 0) + 1; } else log(m); };
  try {
    for (const { args, trustedSource, matches, excludeMatches, filters: n } of byArgs.values()) {
      if (args.length && !matches.size) continue;
      if (!args.length && !excludeMatches.size) continue;
      ok = true;
      scriptlets.compile('edgekit', { args: [...args], trustedSource, matches: matches.size ? [...matches] : undefined, excludeMatches: [...excludeMatches] });
      if (!ok) continue;
      stats.used += n;
      if (args.length) for (const h of matches) sites[worldOf(args[0])].add(h);
    }
  } finally { console.log = log; }

  const template = (name) => readFile(new URL(name, UBO), 'utf8');
  const secret = `ek${createHash('sha256').update(JSON.stringify([...byArgs.keys()])).digest('hex').slice(0, 16)}`;
  const body = scriptlets.commit('edgekit', await template('scriptlet.template.js'), secret);
  const frame = scriptlets.commitFramework(await template('scriptlet-begin.template.js'), await template('scriptlet-end.template.js'), secret);
  const files = {}, hosts = {};
  for (const [world, { code }] of Object.entries(body)) {
    // Each part is its own strict-free script; concatenated exactly as uBlock Origin Lite registers them.
    const parts = await Promise.all([frame[world].beginCode, code, frame[world].endCode].map(async (p) => (await transform(p, { minify: true, legalComments: 'none', target: 'chrome130' })).code));
    files[world.toLowerCase()] = `/* uBlock Origin scriptlets, Copyright (C) 2014-present Raymond Hill, GPL-3.0. Generated by scripts/build-rules.mjs; see NOTICE.md. */\n${once(`${secret}${world}`, parts.join(''))}`;
    hosts[world] = withoutCovered(sites[world]);
  }
  return { files, hosts, stats: { ...stats, refused } };
}
