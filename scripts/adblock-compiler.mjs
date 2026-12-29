// Filter-list syntax (the Adblock Plus / uBlock Origin dialects) to declarativeNetRequest rules and
// cosmetic data. Pure: no network or browser access, so it is unit-testable. Used by build-rules.mjs.
import { domainToASCII } from 'node:url';
import redirectResources from '../src/modules/adblock/vendor/ublock/src/js/redirect-resources.js';

// Higher wins; at equal priority Chrome prefers allow, then block, then redirect.
// A redirect may name its own priority (`redirect=noopjs:10`); up to 8 of it is added.
export const PRIORITY = { param: 1, paramSpecific: 2, paramAllow: 3, block: 10, redirect: 11, noRedirect: 20, allow: 30, important: 40, importantRedirect: 41 };

const ALL_TYPES = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other'];
const TYPES = {
  script: 'script', image: 'image', stylesheet: 'stylesheet', css: 'stylesheet', object: 'object', 'object-subrequest': 'object',
  xmlhttprequest: 'xmlhttprequest', xhr: 'xmlhttprequest', subdocument: 'sub_frame', frame: 'sub_frame', document: 'main_frame',
  doc: 'main_frame', font: 'font', media: 'media', websocket: 'websocket', ping: 'ping', beacon: 'ping', other: 'other',
};
const ALIASES = { '3p': 'third-party', '1p': '~third-party', 'first-party': '~third-party', '~3p': '~third-party', '~1p': 'third-party', '~first-party': 'third-party', from: 'domain', ehide: 'elemhide', ghide: 'generichide', shide: 'specifichide' };
for (const [k, v] of Object.entries({ css: 'stylesheet', xhr: 'xmlhttprequest', frame: 'subdocument', doc: 'document', beacon: 'ping' })) { ALIASES[k] = v; ALIASES[`~${k}`] = `~${v}`; }
// Options that change behaviour in ways declarativeNetRequest cannot express.
const UNSUPPORTED = new Set(['csp', 'permissions', 'replace', 'urlskip', 'uritransform', 'cname', 'header', 'ipaddress', 'strict1p', 'strict3p', 'genericblock', 'inline-script', 'inline-font', 'webrtc', 'urltransform', 'referrerpolicy']);

// Neutral stand-ins, all uBlock Origin's: name or alias → file in static/standins. They come from the extension
// because a page's CSP could refuse a `data:` address, and a CORS request may not be redirected to one.
export const STANDINS = '/modules/adblock/static/standins/';
export const NOOP_JS = `${STANDINS}noop.js`;
export const REDIRECTS = new Map([...redirectResources].filter(([, r]) => !r.params && !r.requiresTrust).flatMap(([file, r]) =>
  [file, r.alias ?? []].flat().map((name) => [name.replace(/^abp-resource:/, ''), { extensionPath: STANDINS + file }])));
for (const [ours, file] of [['blank-text', 'noop.txt'], ['blank-css', 'noop.css'], ['noopcss', 'noop.css'], ['blank-html', 'noop.html'], ['1x1-transparent-gif', '1x1.gif']]) REDIRECTS.set(ours, { extensionPath: STANDINS + file });

const PROCEDURAL = /:(?:has-text|contains|matches-css(?:-before|-after)?|matches-attr|matches-media|matches-path|matches-prop|min-text-length|others|upward|xpath|watch-attr|remove|remove-attr|remove-class|if|if-not|nth-ancestor|-abp-[a-z-]+)\(/;

// ---------- preprocessor ----------
export const ENV = new Set(['env_chromium', 'env_edge', 'env_mv3', 'ext_ubol', 'cap_user_stylesheet']);

function evaluate(expr, env) {
  const t = expr.match(/&&|\|\||!|\(|\)|[\w]+/g) ?? [];
  let i = 0;
  const atom = () => {
    const x = t[i++];
    if (x === '!') return !atom();
    if (x === '(') { const v = or(); i++; return v; }
    return x === 'true' || (x !== 'false' && env.has(x));
  };
  const and = () => { let v = atom(); while (t[i] === '&&') { i++; v = atom() && v; } return v; };
  const or = () => { let v = and(); while (t[i] === '||') { i++; v = and() || v; } return v; };
  return or();
}

/** Apply `!#if` / `!#else` / `!#endif` / `!#include`. `include(name)` returns the text of a sublist. */
export function preprocess(text, include = () => '', env = ENV) {
  const out = [], stack = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const live = stack.every(Boolean);
    if (line.startsWith('!#if ')) stack.push(evaluate(line.slice(5), env));
    else if (line === '!#else') stack.push(!stack.pop());
    else if (line === '!#endif') stack.pop();
    else if (!live) continue;
    else if (line.startsWith('!#include ')) out.push(...preprocess(include(line.slice(10).trim()), include, env));
    else out.push(line);
  }
  return out;
}

// ---------- parsing ----------
export function asciiHost(h) {
  h = h.toLowerCase();
  if (/^[a-z0-9_.-]+$/.test(h)) return /^\.|\.$|\.\./.test(h) ? null : h;
  if (/[\s/:?#@[\]\\*%|^$,]/.test(h)) return null;
  return domainToASCII(h) || null;
}

// `name.*` means the name under any public suffix, which declarativeNetRequest has no way to say. It is spelled
// out for the common suffixes, plus every site of that name found anywhere in the lists (see `learnSites`).
const SUFFIXES = 'com net org io co me to tv cc info biz site online xyz top club live pro app dev us uk co.uk ca de fr es it nl pl ru in eu ch at be se br com.br com.au mx ar ws lol fun link space website world icu vip'.split(' ');
const sites = new Map();
/** Remember which sites exist, so that `name.*` can be spelled out. */
export function learnSites(lines) {
  for (const line of lines) {
    for (const [h] of line.toLowerCase().matchAll(/(?:[a-z0-9_-]+\.)+[a-z]{2,}(?![\w.*-])/g)) {
      const l = h.split('.');
      for (const n of [1, 2]) {
        if (l.length <= n || (n === 2 && !/^(?:ac|co|com|edu|gov|net|or|org)$/.test(l.at(-2)))) continue;
        const name = l.slice(0, -n).join('.');
        (sites.get(name) ?? sites.set(name, new Set()).get(name)).add(h);
      }
    }
  }
}
/** `google.*` → the sites it stands for. `few`: only those known to exist and the four commonest suffixes. */
export function expandEntity(entity, few = false) {
  const name = entity.toLowerCase().replace(/\.\*$/, '');
  if (!asciiHost(name)) return [];
  const known = [...(sites.get(name) ?? [])].filter((h) => !NOT_A_TLD.test(h));
  return [...new Set([...known, ...(few ? SUFFIXES.slice(0, 4) : SUFFIXES).map((s) => `${name}.${s}`)])];
}

/** `a.com|~b.com|google.*` → { include, exclude, entityInclude, entityExclude }; the counts are of what cannot be expressed. */
function domainList(value, sep) {
  const r = { include: [], exclude: [], entityInclude: 0, entityExclude: 0 };
  for (let d of value.split(sep)) {
    d = d.trim();
    const neg = d.startsWith('~');
    if (neg) d = d.slice(1);
    if (d.endsWith('.*') && !d.startsWith('/')) {
      const all = expandEntity(d);
      if (all.length) { r[neg ? 'exclude' : 'include'].push(...all); continue; }
    }
    const host = d.startsWith('/') ? null : asciiHost(d);
    if (host) r[neg ? 'exclude' : 'include'].push(host);
    else r[neg ? 'entityExclude' : 'entityInclude']++;
  }
  return r;
}

const OPTION_START = /\$(?=~?[a-z0-9_][a-z0-9_-]*(?:=|,|$))/i;
const REGEX_OPTIONS = /\/\$(?=~?[a-z0-9_][a-z0-9_-]*(?:=|,|$))/i;

/** Split a network filter into { exception, pattern, regex, options: [[name, value]] } */
export function parseNetwork(line) {
  const exception = line.startsWith('@@');
  let pattern = exception ? line.slice(2) : line, opts = '';
  let regex = null;
  if (pattern.startsWith('/')) {
    // `/re/` or `/re/$options`; an option value may itself end in a slash.
    const end = REGEX_OPTIONS.exec(pattern);
    const body = end ? pattern.slice(0, end.index + 1) : pattern;
    if (body.length > 2 && body.endsWith('/')) { regex = body.slice(1, -1); opts = end ? pattern.slice(end.index + 2) : ''; pattern = ''; }
  }
  if (regex === null) {
    const m = OPTION_START.exec(pattern);
    if (m) { opts = pattern.slice(m.index + 1); pattern = pattern.slice(0, m.index); }
  }
  const options = (opts ? opts.split(/,(?=~?[a-z0-9_][a-z0-9_-]*(?:=|,|$))/i) : []).map((o) => {
    const eq = o.indexOf('=');
    let name = (eq < 0 ? o : o.slice(0, eq)).toLowerCase();
    name = ALIASES[name] ?? name;
    return [name, eq < 0 ? null : o.slice(eq + 1)];
  });
  return { exception, pattern, regex, options };
}

const badKey = (f) => JSON.stringify([f.exception, f.pattern, f.regex, f.options.filter(([n]) => n !== 'badfilter').map(([n, v]) => (v == null ? n : `${n}=${v}`)).sort()]);

const HOSTNAME = /^(?=.*[a-z])[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;
const NOT_A_TLD = /\.(?:js|css|gif|png|jpg|jpeg|svg|webp|php|html?|aspx?|cgi|json|xml|swf|mp4|txt)$/i;

/** ABP pattern → { host } (whole-hostname match), { urlFilter }, {} (matches all) or null (unusable). */
export function convertPattern(pattern) {
  let p = pattern;
  const h = /^\|\|([^/^*|?:]+)\^\*?$/.exec(p)?.[1] ?? /^\|\|([^/^*|?:]+)\/\*?$/.exec(p)?.[1] ?? (HOSTNAME.test(p) && !NOT_A_TLD.test(p) ? p : null);
  if (h && h.includes('.') && !/^[\d.]+$/.test(h)) { const a = asciiHost(h); if (a) return { host: a }; }
  p = p.replace(/\*{2,}/g, '*').replace(/^\*+/, '').replace(/\*+$/, '').replace(/^\|\|\*/, '');
  if (p === '' || p === '|' || p === '||') return {};
  if (/\s/.test(p)) return null;
  if (/[^\x21-\x7e]/.test(p)) {
    const m = /^(\|\|)([^/^*|?]+)(.*)$/.exec(p);
    const a = m && asciiHost(m[2]);
    if (!a) return null;
    p = `||${a}${m[3].replace(/[^\x21-\x7e]+/g, (s) => encodeURIComponent(s))}`;
  }
  return { urlFilter: p };
}

const list = (a) => [...new Set(a)].sort();

/**
 * One network filter → { rules, hide } or { skip: reason }.
 * Each rule is { set: 'net'|'param', priority, type, redirect?, params?, condition }.
 * `hide` lists hosts where the filter switches cosmetic filtering off.
 */
export function compileNetwork(f) {
  const { exception, options } = f;
  const types = new Set(), notTypes = new Set();
  const cond = {};
  let important = false, redirect = null, redirectRule = false, redirectPriority = 0, param, popup = 0, all = false, matchCase = false;
  let domain = null, to = null, deny = null;
  const hideFlags = new Set();
  const notes = [];

  for (const [name, value] of options) {
    const neg = name.startsWith('~'), bare = neg ? name.slice(1) : name;
    if (bare in TYPES) (neg ? notTypes : types).add(TYPES[bare]);
    else if (name === 'all') all = true;
    else if (name === 'popup' || name === 'popunder') popup++;
    else if (name === '~popup') continue;
    else if (name === 'third-party') cond.domainType = 'thirdParty';
    else if (name === '~third-party') cond.domainType = 'firstParty';
    else if (name === 'domain' && value) domain = domainList(value, '|');
    else if (name === 'to' && value) to = domainList(value, '|');
    else if (name === 'denyallow' && value) deny = domainList(value, '|');
    else if (name === 'method' && value) {
      const m = value.toLowerCase().split('|');
      const no = m.filter((x) => x.startsWith('~')).map((x) => x.slice(1));
      if (no.length) cond.excludedRequestMethods = no;
      else cond.requestMethods = m;
    } else if (name === 'important') important = true;
    else if (name === 'match-case') matchCase = true;
    else if (name === 'redirect' || name === 'rewrite' || name === 'redirect-rule') {
      redirect = (value ?? '').replace(/:-?\d+$/, '').replace(/^abp-resource:/, '') || 'none';
      redirectPriority = Math.min(Math.max(+(/:(-?\d+)$/.exec(value ?? '')?.[1] ?? 0), 0), 8);
      redirectRule = name === 'redirect-rule';
    }
    else if (name === 'empty') redirect = 'empty';
    else if (name === 'mp4') redirect = 'noopmp4-1s';
    else if (name === 'removeparam') param = value ?? '';
    else if (name === 'elemhide' || name === 'generichide' || name === 'specifichide') hideFlags.add(name);
    else if (name === 'reason' || /^_+$/.test(name)) continue;
    else if (name === 'badfilter') return { skip: 'badfilter directive' };
    else if (UNSUPPORTED.has(bare)) return { skip: `$${bare} not supported` };
    else return { skip: `unknown option $${bare}` };
  }

  if (popup && !types.size && !all) return { skip: '$popup' };

  // domain= / to= / denyallow=. Entity (`google.*`) and regex domains cannot be expressed: keep the
  // result at least as narrow as the filter for blocks, and never wider blocking for exceptions.
  if (domain) {
    if (!domain.include.length && domain.entityInclude) return { skip: 'domain= only entity or regex' };
    if (domain.entityExclude && !exception) return { skip: 'domain= excludes an entity' };
    if (domain.include.length) cond.initiatorDomains = list(domain.include);
    if (domain.exclude.length) cond.excludedInitiatorDomains = list(domain.exclude);
  }
  const notRequest = [];
  if (to) {
    if (!to.include.length && to.entityInclude) return { skip: 'to= only entity or regex' };
    if (to.entityExclude && !exception) return { skip: 'to= excludes an entity' };
    if (to.include.length) cond.requestDomains = list(to.include);
    notRequest.push(...to.exclude);
  }
  if (deny) {
    if ((deny.entityInclude || deny.entityExclude) && !exception) return { skip: 'denyallow= has an entity' };
    notRequest.push(...deny.include);
  }
  if (notRequest.length) cond.excludedRequestDomains = list(notRequest);

  // Pattern
  let host = null;
  if (f.regex != null) {
    if (/[^\x20-\x7e]/.test(f.regex)) return { skip: 'non-ASCII regex' };
    cond.regexFilter = f.regex;
  } else {
    const p = convertPattern(f.pattern);
    if (!p) return { skip: 'pattern not expressible' };
    if (p.host) {
      if (cond.requestDomains) cond.urlFilter = `||${p.host}^`;
      else host = p.host;
    } else if (p.urlFilter) cond.urlFilter = p.urlFilter;
  }
  if (matchCase) cond.isUrlFilterCaseSensitive = true;

  // Exceptions that switch cosmetic filtering off.
  const hide = [];
  if (exception) {
    const hf = new Set(hideFlags);
    if (types.has('main_frame') || all) hf.add('elemhide');
    if (hf.size) {
      const fromPattern = host ?? /^\|\|([a-z0-9_.-]+\.[a-z0-9-]+)[/^]/i.exec(f.pattern)?.[1]?.toLowerCase();
      const entity = /^\|\|([a-z0-9_.-]+\.\*)\^?$/i.exec(f.pattern)?.[1];
      const hosts = entity ? expandEntity(entity, true) : fromPattern ? [fromPattern] : f.regex == null && /^\*?$/.test(f.pattern) ? (domain?.include ?? []) : [];
      if (!hosts.length && hideFlags.size) return { skip: 'cosmetic exception without a plain host' };
      for (const flag of hf) for (const h of hosts) hide.push([flag, h]);
      if (hideFlags.size && !types.size && !all) return { rules: [], hide };
    }
  } else if (hideFlags.size) return { skip: 'cosmetic option on a blocking filter' };

  const hostCond = host ? { requestDomains: [host] } : {};
  const narrow = host || cond.urlFilter || cond.regexFilter || cond.requestDomains || cond.initiatorDomains;

  // removeparam
  if (param !== undefined) {
    if (param.startsWith('~')) return { skip: 'negated removeparam' };
    if (param.startsWith('/') || param.includes('*') || param.includes('|')) return { skip: 'regex removeparam' };
    if (exception && !narrow) return { skip: 'unconditional removeparam exception' };
    const t = types.size ? list([...types].filter((x) => !notTypes.has(x))) : ALL_TYPES.filter((x) => !notTypes.has(x));
    const base = { set: 'param', type: exception ? 'allow' : 'redirect', priority: exception ? PRIORITY.paramAllow : narrow ? PRIORITY.paramSpecific : PRIORITY.param };
    if (!exception) base.params = param ? [param] : null; // null: drop the whole query
    if (!exception && !param && !narrow) return { skip: 'unconditional query removal' };
    return { rules: splitByFrame(base, { ...cond, ...hostCond }, t), hide };
  }

  if (!narrow) return { skip: 'too broad (no pattern and no domain)' };

  let resourceTypes, excludedResourceTypes;
  if (all) resourceTypes = ALL_TYPES.filter((x) => !notTypes.has(x));
  else if (types.size) resourceTypes = list([...types].filter((x) => !notTypes.has(x)));
  else if (notTypes.size) excludedResourceTypes = list([...notTypes, 'main_frame']);
  if (resourceTypes && !resourceTypes.length) return { skip: 'no resource types left' };

  const rule = { set: 'net', type: 'block', priority: important ? PRIORITY.important : PRIORITY.block };
  let note;
  if (exception && redirect) {
    // Not an allow rule: the request stays blocked, only without the stand-in.
    if (redirect !== 'none' && !REDIRECTS.has(redirect)) return { skip: 'redirect exception' };
    rule.priority = PRIORITY.noRedirect;
  } else if (exception) {
    rule.type = 'allow';
    rule.priority = PRIORITY.allow;
    // `$document` allows the whole page, including what it loads.
    const frames = resourceTypes?.includes('main_frame') && !all;
    if (frames) {
      const rest = resourceTypes.filter((t) => t !== 'main_frame' && t !== 'sub_frame');
      const c = { ...cond, ...hostCond };
      if (c.initiatorDomains) { c.requestDomains ??= c.initiatorDomains; delete c.initiatorDomains; }
      const rules = [{ ...rule, type: 'allowAllRequests', condition: { ...c, resourceTypes: ['main_frame', 'sub_frame'] } }];
      if (rest.length) rules.push({ ...rule, condition: { ...cond, ...hostCond, resourceTypes: rest } });
      return { rules, hide };
    }
  } else if (redirect && redirect !== 'none') {
    const r = REDIRECTS.get(redirect);
    if (r) { rule.type = 'redirect'; rule.redirect = r; rule.priority = (important ? PRIORITY.importantRedirect : PRIORITY.redirect) + redirectPriority; }
    else if (redirectRule) return { skip: '$redirect-rule to an unknown resource' };
    else note = 'redirect to an unbundled resource: blocked without a stand-in';
  }
  const condition = { ...cond, ...hostCond };
  if (excludedResourceTypes) condition.excludedResourceTypes = excludedResourceTypes;
  const rules = resourceTypes ? splitByFrame(rule, condition, resourceTypes) : [{ ...rule, condition }];
  // These change how a request is blocked, never whether: compile() keeps those that a block covers.
  const onlyIfBlocked = redirectRule || (exception && !!redirect);
  return { rules, hide, note, ...(onlyIfBlocked && { onlyIfBlocked }) };
}

/** `domain=` names the page. For a navigation that page is the request itself, not its initiator. */
function splitByFrame(rule, condition, types) {
  if (!condition.initiatorDomains || !types.includes('main_frame')) return [{ ...rule, condition: { ...condition, resourceTypes: types } }];
  const rest = types.filter((t) => t !== 'main_frame');
  const nav = { ...condition, requestDomains: condition.requestDomains ?? condition.initiatorDomains, resourceTypes: ['main_frame'] };
  delete nav.initiatorDomains;
  return [{ ...rule, condition: nav }, ...(rest.length ? [{ ...rule, condition: { ...condition, resourceTypes: rest } }] : [])];
}

// ---------- cosmetic ----------
const COSMETIC = /^([^\s|^$"]*?)#(@?)(\$\?|\$|\?|%)?#(.+)$/;

/** → { exception, include, exclude, selector } | { skip } | null when not a cosmetic filter. */
export function parseCosmetic(line) {
  const m = COSMETIC.exec(line);
  if (!m || (m[1].includes('/') && !m[1].startsWith('/'))) return null;
  const [, domains, at, ext, body] = m;
  if (ext) return { skip: 'extended CSS / snippet syntax' };
  const selector = body.trim();
  if (selector.startsWith('+js(') || selector.startsWith('script:')) return { skip: 'scriptlet' };
  if (selector.startsWith('^')) return { skip: 'HTML filtering' };
  if (selector.includes(':style(')) return { skip: ':style() filter' };
  if (PROCEDURAL.test(selector)) return { skip: 'procedural selector' };
  if (/[{}]|\/\*|\\$/.test(selector)) return { skip: 'CSS injection or brace syntax' };
  const include = [], exclude = [];
  let dropped = 0;
  for (let d of domains ? domains.split(',') : []) {
    const neg = d.startsWith('~');
    if (neg) d = d.slice(1);
    let host = null;
    if (d.endsWith('.*')) { const a = asciiHost(d.slice(0, -2)); host = a && `${a}.*`; }
    else if (!d.startsWith('/') && !d.startsWith('[')) host = asciiHost(d);
    if (host) (neg ? exclude : include).push(host);
    else dropped++;
  }
  if (dropped && !include.length) return { skip: 'regex or unusable domain' };
  return { exception: !!at, include, exclude, selector };
}

/**
 * The selectors allowed in the stylesheet that every page gets. Chrome files a rule under the id, class,
 * attribute or tag of its last compound and only tests elements that have it, so an id or class (or one
 * bare tag name) is required. Measured on 8,000 elements (full style recalc, 33 ms without any sheet):
 * 13,228 id/class selectors +1 ms; 353 `tag[attr]` selectors +10 ms; 95 attribute-only selectors +2 ms.
 */
export function isCheapGeneric(sel) {
  // Attribute tests collapse to [] so that their quoted values cannot look like selector syntax.
  const s = sel.replace(/\[\s*[\w-]+\s*(?:[~|^$*]?=\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]\s"']+)(?:\s+[is])?)?\s*\]/g, '[]');
  if (/[:,+~*()\\]|\[(?!\])/.test(s)) return false;
  const parts = s.split(/\s*>\s*|\s+/);
  if (parts.length > 2) return false;
  if (parts.length === 1 && /^[a-z][a-z0-9-]*$/i.test(s)) return true;
  const last = parts[parts.length - 1];
  return /[#.]/.test(last) && /^(?:[a-z][a-z0-9-]*)?(?:[#.]-?[_a-z][\w-]*|\[\])+$/i.test(last);
}

// ---------- assembly ----------
const host2 = (h, set) => { for (let i = 0; i >= 0; i = h.indexOf('.', i) + 1 || -1) if (set.has(h.slice(i))) return true; return false; };

/**
 * lists: [{ id, gate, lines }] → { rulesets: {id: rules[]}, params: rules[], cosmetic, popups, stats }
 * `gate` groups lists that are switched on together, so that duplicates across them can be dropped.
 */
export function compile(lists, { extraParams = [], validSelector = () => true } = {}) {
  sites.clear();
  for (const l of lists) learnSites(l.lines);
  const stats = {};
  const bad = new Set();
  const parsed = lists.map(({ id, gate, lines }) => {
    const s = (stats[id] = { network: 0, cosmetic: 0, skipped: {}, notes: {} });
    const net = [], css = [];
    for (const line of lines) {
      if (!line || line.startsWith('!') || line.startsWith('[') || line === '#' || line.startsWith('# ')) continue;
      const c = parseCosmetic(line);
      if (c) { s.cosmetic++; css.push(c); continue; }
      s.network++;
      const f = parseNetwork(line);
      if (f.options.some(([n]) => n === 'badfilter')) bad.add(badKey(f));
      net.push(f);
    }
    return { id, gate, net, css };
  });

  const count = (s, kind, reason, n = 1) => { s[kind][reason] = (s[kind][reason] ?? 0) + n; };
  const hide = { elemhide: new Set(), generichide: new Set(), specifichide: new Set() };
  const out = [], paramRules = [], later = [], popups = [];
  for (const { id, gate, net, css } of parsed) {
    const s = stats[id];
    for (const f of net) {
      if (f.options.some(([n]) => n === 'badfilter')) { count(s, 'notes', 'badfilter directives applied'); continue; }
      if (bad.has(badKey(f))) { count(s, 'skipped', 'cancelled by $badfilter'); continue; }
      const r = compileNetwork(f), popup = compilePopup(f);
      if (popup) popups.push({ ...popup, gate });
      if (r.skip) { if (!(popup && r.skip === '$popup')) count(s, 'skipped', r.skip); continue; }
      if (r.note) count(s, 'notes', r.note);
      for (const [flag, h] of r.hide) hide[flag].add(h);
      if (r.onlyIfBlocked) { later.push([r.rules, s]); continue; }
      for (const rule of r.rules) (rule.set === 'param' ? paramRules : out).push({ ...rule, list: id, gate });
    }
    for (const c of css) {
      if (c.selector && !validSelector(c.selector)) c.skip = 'selector Chromium rejects';
      if (c.skip) count(s, 'skipped', c.skip);
    }
  }

  const blocker = blockerOf(out);
  for (const [rules, s] of later) {
    for (const rule of rules) {
      // It joins the list that does the blocking, so that the two are switched off together.
      const by = blocker(rule);
      if (by) out.push({ ...rule, list: by.list, gate: by.gate });
      else count(s, 'skipped', '$redirect-rule for something no list is known to block');
    }
  }

  const rulesets = {};
  for (const l of lists) rulesets[l.id] = [];
  for (const r of optimise(out)) rulesets[r.list].push(toDnr(r));
  if (extraParams.length) paramRules.push({ set: 'param', type: 'redirect', priority: PRIORITY.param, params: list(extraParams), condition: { resourceTypes: ['main_frame', 'sub_frame'] }, list: 'params', gate: 'params' });
  const params = mergeParams(paramRules, extraParams).map(toDnr);

  for (const id of Object.keys(rulesets)) rulesets[id] = number(rulesets[id]);
  return { rulesets, params: number(params), cosmetic: compileCosmetic(parsed.flatMap((p) => p.css), hide), popups: mergePopups(popups), stats };
}

/** → (rule) => the block rule that stops everything `rule` could match, if there is one whose whole host is blocked. */
function blockerOf(rules) {
  const byHost = new Map();
  for (const r of rules) {
    const c = r.condition;
    if (r.type !== 'block' || c.urlFilter || c.regexFilter || c.initiatorDomains || c.excludedInitiatorDomains || c.excludedRequestDomains || c.requestMethods || c.excludedRequestMethods) continue;
    for (const h of c.requestDomains ?? []) (byHost.get(h) ?? byHost.set(h, []).get(h)).push(r);
  }
  const covers = (b, c) => (!b.domainType || b.domainType === c.domainType)
    && (b.resourceTypes ? !!c.resourceTypes?.every((t) => b.resourceTypes.includes(t))
      : !(b.excludedResourceTypes ?? ['main_frame']).some((t) => (c.resourceTypes ? c.resourceTypes.includes(t) : !c.excludedResourceTypes?.includes(t) && t !== 'main_frame')));
  return ({ condition: c }) => {
    const hosts = c.requestDomains ?? [/^\|\|([a-z0-9_.-]+\.[a-z0-9-]+)[/^:?]/i.exec(c.urlFilter ?? '')?.[1]?.toLowerCase()].filter(Boolean);
    const found = hosts.map((h) => {
      for (let i = 0; i >= 0; i = h.indexOf('.', i) + 1 || -1) { const b = byHost.get(h.slice(i))?.find((r) => covers(r.condition, c)); if (b) return b; }
      return null;
    });
    return found.length && found.every(Boolean) ? found[0] : null;
  };
}

// ---------- popups ----------
/** A filter that also covers new tabs → { allow, host | re, from?, notFrom?, party? }, else null. */
export function compilePopup(f) {
  const names = f.options.map(([n]) => n);
  if (!names.some((n) => n === 'popup' || n === 'popunder' || (n === 'all' && !f.exception)) || names.includes('~popup')) return null;
  const out = { allow: f.exception };
  for (const [name, value] of f.options) {
    if (name === 'third-party' || name === '~third-party') out.party = name === 'third-party' ? 3 : 1;
    else if (name === 'domain' && value) {
      const d = domainList(value, '|');
      if ((!d.include.length && d.entityInclude) || (d.entityExclude && !f.exception)) return null;
      if (d.include.length) out.from = list(d.include);
      if (d.exclude.length) out.notFrom = list(d.exclude);
    } else if (!(name in TYPES || name.slice(1) in TYPES || /^(?:popup|popunder|all|match-case|important|reason|_+)$/.test(name))) return null;
  }
  if (f.regex != null) out.re = f.regex;
  else {
    const p = convertPattern(f.pattern);
    if (!p) return null;
    if (p.host) out.host = p.host;
    else if (p.urlFilter) out.re = filterRegex(p.urlFilter);
    else if (!out.from) return null; // every new tab of every page
    else out.re = '';
  }
  if (out.re) try { new RegExp(out.re, 'i'); } catch { return null; }
  return out;
}
/** A `urlFilter` as the source of an equivalent regular expression. */
export function filterRegex(u) {
  const start = u.startsWith('||') ? '^[a-z-]+://(?:[^/?#]*\\.)?' : u.startsWith('|') ? '^' : '';
  let body = u.replace(/^\|\|?/, ''), end = '';
  if (body.endsWith('|')) { body = body.slice(0, -1); end = '$'; }
  return start + body.replace(/[.+?${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^\\w.%-]|$)') + end;
}
/** → { ads|...: { block: { hosts, rest }, allow: { hosts, rest } } }; `hosts` are those without further conditions. */
function mergePopups(popups) {
  const out = {};
  for (const { allow, gate, ...p } of popups) {
    const g = (out[gate] ??= { block: { hosts: new Set(), rest: new Map() }, allow: { hosts: new Set(), rest: new Map() } })[allow ? 'allow' : 'block'];
    if (p.host && Object.keys(p).length === 1) g.hosts.add(p.host);
    else g.rest.set(JSON.stringify(p), p);
  }
  for (const g of Object.values(out)) for (const k of ['block', 'allow']) g[k] = { hosts: list([...g[k].hosts].filter((h) => !host2(h.slice(h.indexOf('.') + 1), g[k].hosts))), rest: [...g[k].rest.values()] };
  return out;
}

const number = (rules) => rules.map((r) => JSON.stringify(r)).sort().map((s, i) => ({ id: i + 1, ...JSON.parse(s) }));

function toDnr({ type, priority, redirect, params, condition }) {
  const action = { type };
  if (params !== undefined) action.redirect = { transform: params ? { queryTransform: { removeParams: params } } : { query: '' } };
  else if (redirect) action.redirect = redirect;
  return { priority, action, condition };
}

const keyOf = (r, omit) => JSON.stringify([r.gate, r.type, r.priority, r.redirect ?? null, Object.entries(r.condition).filter(([k]) => k !== omit).sort(([a], [b]) => a.localeCompare(b))]);

/** Union `field` across rules that are otherwise identical. */
function merge(rules, field, eligible) {
  const groups = new Map(), rest = [];
  for (const r of rules) {
    if (!eligible(r)) { rest.push(r); continue; }
    const k = keyOf(r, field);
    const g = groups.get(k);
    if (g) for (const d of r.condition[field]) g.set.add(d);
    else groups.set(k, { rule: r, set: new Set(r.condition[field]) });
  }
  for (const { rule, set } of groups.values()) {
    // A domain already covered by a parent in the same list adds nothing.
    const domains = [...set].filter((d) => !d.includes('.') || !host2(d.slice(d.indexOf('.') + 1), set)).sort();
    rest.push({ ...rule, condition: { ...rule.condition, [field]: domains } });
  }
  return rest;
}

export function optimise(rules) {
  // 1. Plain hostname rules sharing all other conditions → one rule with requestDomains.
  const patternless = (r) => !r.condition.urlFilter && !r.condition.regexFilter;
  let out = merge(rules, 'requestDomains', (r) => patternless(r) && r.condition.requestDomains);
  // 2. The same pattern for several pages → one rule with initiatorDomains.
  out = merge(out, 'initiatorDomains', (r) => !patternless(r) && r.condition.initiatorDomains);

  // 3. Drop rules that a broader rule of the same kind already covers.
  const exact = new Set(), everywhere = new Set(out.filter((r) => !r.condition.initiatorDomains && !r.condition.excludedInitiatorDomains).map((r) => keyOf(r)));
  const blocked = out.filter((r) => r.type === 'block' && patternless(r) && !r.condition.initiatorDomains && !r.condition.excludedInitiatorDomains && !r.condition.excludedRequestDomains && !r.condition.requestMethods && !r.condition.excludedRequestMethods && !r.condition.excludedResourceTypes && r.condition.requestDomains)
    .map((r) => ({ r, hosts: new Set(r.condition.requestDomains) }));
  const covers = (b, r) => b.r !== r && b.r.gate === r.gate && b.r.priority === r.priority
    && (!b.r.condition.domainType || b.r.condition.domainType === r.condition.domainType)
    && (b.r.condition.resourceTypes
      ? r.condition.resourceTypes?.every((t) => b.r.condition.resourceTypes.includes(t))
      : !r.condition.resourceTypes?.includes('main_frame'));
  return out.filter((r) => {
    if (r.condition.initiatorDomains && everywhere.has(keyOf({ ...r, condition: without(r.condition, 'initiatorDomains') }))) return false;
    const k = keyOf(r);
    if (exact.has(k)) return false;
    exact.add(k);
    if (r.type !== 'block') return true;
    const h = /^\|\|([a-z0-9_.-]+\.[a-z0-9-]+)[/^:?]/i.exec(r.condition.urlFilter ?? '')?.[1]?.toLowerCase();
    return !(h && blocked.some((b) => covers(b, r) && host2(h, b.hosts)));
  });
}
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };

/**
 * Only one redirect applies per request, and one that changes nothing does not fall through to the next.
 * So there is one rule per set of conditions and resource type, and every narrower rule (which outranks
 * the unconditional ones) also removes the common parameters.
 */
function mergeParams(rules, common) {
  const groups = new Map(), allows = new Map();
  for (const r of rules) {
    const { resourceTypes, ...rest } = r.condition;
    const k = keyOf({ ...r, gate: '', condition: rest });
    if (r.type !== 'redirect') { allows.set(k + resourceTypes, r); continue; }
    const g = groups.get(k) ?? groups.set(k, { rule: r, types: new Map() }).get(k);
    // null means "drop the whole query", which swallows any parameter list.
    for (const t of resourceTypes) g.types.set(t, r.params === null || g.types.get(t) === null ? null : [...(g.types.get(t) ?? []), ...r.params]);
  }
  const global = [...groups.values()].filter((g) => g.rule.priority === PRIORITY.param).flatMap((g) => [...g.types.values()].flatMap((p) => p ?? []));
  const out = [...allows.values()];
  for (const { rule, types } of groups.values()) {
    const same = new Map();
    for (const [t, p] of types) {
      const params = p && list(rule.priority === PRIORITY.param ? p : [...p, ...common, ...global]);
      const k = JSON.stringify(params);
      (same.get(k) ?? same.set(k, { params, types: [] }).get(k)).types.push(t);
    }
    for (const { params, types: t } of same.values()) out.push({ ...rule, params, condition: { ...rule.condition, resourceTypes: list(t) } });
  }
  return out;
}

/**
 * → { generic, partial, partialExclude, genericExclude, specific: { s: [selector], h: {host: [i]}, x: {host: [i]}, off: [host] } }
 * `generic` goes to every page; `partial` to every page except `partialExclude`; `specific` is only
 * read by the background worker.
 */
export function compileCosmetic(filters, hide, cheap = isCheapGeneric) {
  const generic = new Map(), offEverywhere = new Set(), hosts = new Map(), except = new Map(), negated = new Map();
  const add = (map, k, v) => (map.get(k) ?? map.set(k, new Set()).get(k)).add(v);
  let dropped = 0;
  for (const f of filters) {
    if (f.skip) continue;
    if (f.exception) {
      if (!f.include.length) offEverywhere.add(f.selector);
      else for (const h of f.include) add(except, h, f.selector);
    } else if (f.include.length) {
      for (const h of f.include) add(hosts, h, f.selector);
      for (const h of f.exclude) add(except, h, f.selector);
    } else {
      generic.set(f.selector, true);
      for (const h of f.exclude) add(negated, f.selector, h);
    }
  }
  const excepted = new Map();
  for (const [h, sels] of except) for (const s of sels) if (generic.has(s)) add(excepted, s, h);
  for (const [s, hs] of negated) for (const h of hs) add(excepted, s, h);

  const all = [], partial = [], partialExclude = new Set();
  for (const s of generic.keys()) {
    if (offEverywhere.has(s)) continue;
    if (!cheap(s)) { dropped++; continue; }
    const ex = excepted.get(s);
    // An entity (`google.*`) cannot be a match pattern, so such a selector is left out rather than applied there.
    if (!ex) all.push(s);
    else if ([...ex].some((h) => h.endsWith('.*'))) dropped++;
    else { partial.push(s); for (const h of ex) partialExclude.add(h); }
  }

  const table = [], index = new Map(), h = {}, x = {};
  const id = (s) => index.get(s) ?? (index.set(s, table.push(s) - 1), table.length - 1);
  for (const [host, sels] of [...hosts].sort()) {
    const l = [...sels].filter((s) => !offEverywhere.has(s)).map(id);
    if (l.length) h[host] = l;
  }
  for (const [host, sels] of [...except].sort()) {
    const l = [...sels].filter((s) => index.has(s)).map((s) => index.get(s));
    if (l.length) x[host] = l;
  }
  const off = list([...hide.specifichide, ...hide.elemhide]);
  return {
    generic: all, partial, partialExclude: list([...partialExclude]),
    genericExclude: list([...hide.generichide, ...hide.elemhide]),
    specific: { s: table, h, x, off }, droppedGeneric: dropped,
  };
}
