import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import {
  compile, compileCosmetic, compileNetwork, convertPattern, isCheapGeneric, parseCosmetic, parseNetwork, preprocess, asciiHost,
  compilePopup, NOOP_JS, PRIORITY, STANDINS,
} from '../scripts/adblock-compiler.mjs';
import { cosmeticFor, keysFor, hostCache } from '../src/modules/adblock/lookup.js';
import { personalRules } from '../src/modules/adblock/personal.js';
import { isPopupAd, prepare } from '../src/modules/adblock/popup-match.js';
import { covering, remember } from '../src/modules/adblock/scriptlet-hosts.js';
import { addCosmetic, buildScriptlets, parseExtended, unsafeStyle, withoutCovered } from '../scripts/ubo-extended.mjs';

const net = (line) => compileNetwork(parseNetwork(line));
const one = (line) => {
  const r = net(line);
  assert.equal(r.skip, undefined, `${line}: ${r.skip}`);
  assert.equal(r.rules.length, 1, line);
  return r.rules[0];
};
const build = (...lines) => compile([{ id: 'l', gate: 'ads', lines }]);
const rules = (...lines) => build(...lines).rulesets.l;

test('plain hostnames become requestDomains', () => {
  for (const line of ['||ads.example^', '||Ads.Example^', '||ads.example/', '||ads.example^*', 'ads.example']) {
    assert.deepEqual(one(line).condition, { requestDomains: ['ads.example'] }, line);
  }
  assert.equal(one('||ads.example^').type, 'block');
  assert.equal(one('||ads.example^').priority, PRIORITY.block);
});

test('everything else stays a urlFilter', () => {
  const f = (line) => one(line).condition.urlFilter;
  assert.equal(f('||ads.example'), '||ads.example', 'no separator: also matches ads.example.evil');
  assert.equal(f('||ads.example^|'), '||ads.example^|');
  assert.equal(f('||ads.example/banner^'), '||ads.example/banner^');
  assert.equal(f('**/banner/*'), '/banner/');
  assert.equal(f('|https://x.example/a|'), '|https://x.example/a|');
  assert.equal(f('||1.2.3.4^'), '||1.2.3.4^');
  assert.equal(f('/ad.js'), '/ad.js');
  assert.deepEqual(convertPattern('||*ads.gif'), { urlFilter: 'ads.gif' });
  assert.deepEqual(convertPattern('*'), {});
  assert.equal(convertPattern('two words'), null);
});

test('non-ASCII domains are punycoded', () => {
  assert.equal(asciiHost('bücher.example'), 'xn--bcher-kva.example');
  assert.deepEqual(convertPattern('||bücher.example^'), { host: 'xn--bcher-kva.example' });
  assert.equal(convertPattern('||bücher.example/é').urlFilter, '||xn--bcher-kva.example/%C3%A9');
});

test('party and resource type options', () => {
  assert.equal(one('||a.example^$third-party').condition.domainType, 'thirdParty');
  assert.equal(one('||a.example^$3p').condition.domainType, 'thirdParty');
  assert.equal(one('||a.example^$1p').condition.domainType, 'firstParty');
  assert.equal(one('||a.example^$~third-party').condition.domainType, 'firstParty');
  assert.deepEqual(one('||a.example^$script,xhr,frame,css,beacon').condition.resourceTypes, ['ping', 'script', 'stylesheet', 'sub_frame', 'xmlhttprequest']);
  assert.deepEqual(one('||a.example^$~script,~image').condition.excludedResourceTypes, ['image', 'main_frame', 'script'], 'negation must not reach navigations');
  assert.deepEqual(one('||a.example^$document').condition.resourceTypes, ['main_frame']);
  assert.ok(one('||a.example^$all').condition.resourceTypes.includes('main_frame'));
});

test('domain=, to=, denyallow=, method=, match-case', () => {
  const c = one('/ad.$domain=a.example|~b.a.example,script').condition;
  assert.deepEqual([c.initiatorDomains, c.excludedInitiatorDomains], [['a.example'], ['b.a.example']]);
  assert.deepEqual(one('/ad.$from=a.example').condition.initiatorDomains, ['a.example']);
  assert.deepEqual(one('*$script,3p,denyallow=cdn.example,domain=a.example').condition.excludedRequestDomains, ['cdn.example']);
  assert.deepEqual(one('*$script,to=b.example|~c.example,domain=a.example').condition.requestDomains, ['b.example']);
  assert.deepEqual(one('||a.example^$to=b.example').condition, { requestDomains: ['b.example'], urlFilter: '||a.example^' });
  assert.deepEqual(one('||a.example^$method=post|get').condition.requestMethods, ['post', 'get']);
  assert.equal(one('/AdX$match-case').condition.isUrlFilterCaseSensitive, true);
});

test('entity and regex domains never widen a filter', () => {
  assert.deepEqual(one('.ad.$domain=/a[0-9]/|b.example').condition.initiatorDomains, ['b.example']);
  assert.match(net('.ad.$domain=/a[0-9]/').skip, /entity/);
  assert.match(net('.ad.$domain=~/a[0-9]/').skip, /entity/);
  assert.equal(net('@@.ad.$domain=~/a[0-9]/').skip, undefined, 'dropping an exclusion from an exception only allows more');
});

test('`name.*` is spelled out: common endings, and the sites the lists name', () => {
  const find = (rs) => rs.find((r) => r.condition.urlFilter === '/ad.').condition;
  const include = find(rules('/ad.$domain=stream.*', '||cdn.stream.bz^', 'stream.gdn##.x', '/stream.js')).initiatorDomains;
  for (const h of ['stream.com', 'stream.to', 'stream.co.uk', 'stream.gdn']) assert.ok(include.includes(h), h);
  assert.ok(!include.some((h) => /\.(?:js|\*)$/.test(h) || h.includes('cdn')), 'neither files nor other names');
  assert.ok(find(rules('/ad.$domain=~stream.*')).excludedInitiatorDomains.includes('stream.com'));
  const hide = net('@@||stream.*^$ghide').hide;
  assert.ok(hide.some(([k, h]) => k === 'generichide' && h === 'stream.com') && hide.length < 10);
});

test('exceptions, importance and priorities', () => {
  assert.deepEqual([one('@@||a.example/ok^').type, one('@@||a.example/ok^').priority], ['allow', PRIORITY.allow]);
  assert.equal(one('||a.example^$important').priority, PRIORITY.important);
  assert.ok(PRIORITY.important > PRIORITY.allow && PRIORITY.allow > PRIORITY.redirect && PRIORITY.redirect > PRIORITY.block && PRIORITY.block > PRIORITY.paramAllow);
  const doc = one('@@||a.example^$document');
  assert.equal(doc.type, 'allowAllRequests');
  assert.deepEqual(doc.condition.resourceTypes, ['main_frame', 'sub_frame']);
  assert.deepEqual(net('@@||a.example^$document').hide, [['elemhide', 'a.example']]);
});

test('cosmetic exceptions written as network filters', () => {
  assert.deepEqual(net('@@||a.example^$ghide'), { rules: [], hide: [['generichide', 'a.example']] });
  assert.deepEqual(net('@@||a.example/path$ehide').hide, [['elemhide', 'a.example']]);
  assert.deepEqual(net('@@*$shide,domain=a.example|b.example').hide, [['specifichide', 'a.example'], ['specifichide', 'b.example']]);
  assert.match(net('@@*$ghide,domain=/a/').skip, /entity/);
  assert.match(net('@@||a.example*$ghide').skip, /plain host/);
});

test('regex filters and their options', () => {
  assert.equal(one('/banner\\d+/').condition.regexFilter, 'banner\\d+');
  assert.deepEqual(one('/ad$/$script').condition, { regexFilter: 'ad$', resourceTypes: ['script'] });
  const f = parseNetwork('/a\\/b\\.js$/$script,header=via:/1\\.1 google$/');
  assert.equal(f.regex, 'a\\/b\\.js$');
  assert.deepEqual(f.options.map((o) => o[0]), ['script', 'header']);
  assert.match(net('/a/$script,header=via:/x/').skip, /header/);
  assert.equal(parseNetwork('||a.example/x$y$script').pattern, '||a.example/x$y');
  assert.equal(parseNetwork('&uuid=$third-party').pattern, '&uuid=');
});

test('redirects use neutral stand-ins, and fall back to a plain block', () => {
  const js = one('||a.example/ads.js$script,redirect=noopjs:10');
  assert.deepEqual([js.type, js.redirect], ['redirect', { extensionPath: NOOP_JS }]);
  assert.ok(js.priority > one('||a.example/ads.js$script,redirect=noopjs:5').priority && js.priority < PRIORITY.noRedirect, 'the filter may rank it, within limits');
  assert.equal(one('||a.example/ads.js$script,redirect=noopjs').priority, PRIORITY.redirect);
  assert.equal(one('||a.example/p.gif$image,redirect=1x1.gif').redirect.extensionPath, `${STANDINS}1x1.gif`);
  assert.equal(one('||a.example/a.js$script,redirect=noopjs,important').priority, PRIORITY.importantRedirect);
  // Players and pages wait for these scripts, so they get uBlock's working substitutes.
  assert.equal(one('||a.example/ima3.js$script,redirect=google-ima.js').redirect.extensionPath, `${STANDINS}google-ima.js`);
  assert.equal(one('||a.example/ga.js$script,redirect=google-analytics.com/analytics.js').redirect.extensionPath, `${STANDINS}google-analytics_analytics.js`);
  for (const name of ['no-such.js', 'google-ima-dai.js', 'click2load.html']) {
    const r = net(`||a.example/x.js$script,redirect=${name}`);
    assert.equal(r.rules[0].type, 'block', name);
    assert.match(r.note, /without a stand-in/);
  }
});

test('$redirect-rule and redirect exceptions apply only to what is blocked anyway', () => {
  const of = (...lines) => rules(...lines).map((r) => [r.action.type, r.priority]);
  assert.deepEqual(of('||a.example^', '||a.example/x.js$script,redirect-rule=noopjs').sort(), [['block', PRIORITY.block], ['redirect', PRIORITY.redirect]].sort());
  assert.deepEqual(of('||cdn.a.example/x.js$script,redirect-rule=noopjs'), [], 'would block a request nothing blocks');
  assert.deepEqual(of('||a.example^$image', '||a.example/x.js$script,redirect-rule=noopjs').length, 1, 'other type');
  assert.deepEqual(of('||a.example^$3p', '||a.example/x.js$script,redirect-rule=noopjs').length, 1, 'other party');
  assert.ok(of('||a.example^', '@@||a.example^$redirect=noopjs,script').some(([t, p]) => t === 'block' && p === PRIORITY.noRedirect));
  assert.match(net('||a.example^$redirect-rule=no-such').skip, /unknown resource/);
});

test('pop-up filters', () => {
  const lines = ['||pop.example^$popup', '||cond.example^$popup,third-party', '||path.example/go^$popup', '*$popup,domain=opener.example', '||all.example^$all',
    '@@||ok.pop.example^$popup', '||site.example^$popup,domain=~nice.example', '$popup'];
  const data = prepare(JSON.parse(JSON.stringify(build(...lines).popups)));
  const ad = (url, from = 'page.example') => isPopupAd(data, ['ads'], url, from);
  for (const u of ['https://pop.example/', 'https://x.pop.example/a?b', 'https://cond.example/', 'https://path.example/go/1', 'https://path.example/go', 'https://all.example/', 'https://site.example/']) assert.ok(ad(u), u);
  for (const u of ['https://ok.pop.example/', 'https://notpop.example/', 'https://path.example/gone', 'https://path.example/', 'https://other.example/?u=pop.example', 'about:blank']) assert.ok(!ad(u), u);
  assert.ok(!ad('https://cond.example/', 'www.cond.example'), 'same site');
  assert.ok(ad('https://anything.test/', 'www.opener.example'));
  assert.ok(!ad('https://site.example/', 'nice.example'));
  assert.ok(!isPopupAd(data, ['trackers'], 'https://pop.example/', 'page.example'), 'list switched off');
  assert.equal(compilePopup(parseNetwork('||a.example^$script')), null);
});

test('unsupported options are skipped with a reason, not guessed at', () => {
  for (const [line, reason] of [
    ['||a.example^$popup', /popup/], ['||a.example^$csp=script-src', /csp/], ['||a.example^$replace=/a/b/', /replace/],
    ['||a.example^$frobnicate', /unknown/], ['*$script,3p', /too broad/], ['||a.example^$strict3p', /strict3p/],
  ]) assert.match(net(line).skip, reason, line);
  assert.equal(net('||a.example^$popup,script').skip, undefined, 'other types on a popup filter still apply');
});

test('removeparam', () => {
  const [r] = build('*$removeparam=spam').params;
  assert.deepEqual(r.action, { type: 'redirect', redirect: { transform: { queryTransform: { removeParams: ['spam'] } } } });
  assert.equal(r.priority, PRIORITY.param);
  assert.deepEqual(build('||a.example^$removeparam').params[0].action.redirect.transform, { query: '' });
  assert.match(net('*$removeparam=/^x/').skip, /regex/);
  assert.match(net('||a.example^$removeparam=~x').skip, /negated/);
  assert.equal(build('@@||a.example^$removeparam=x').params[0].priority, PRIORITY.paramAllow);
});

test('one redirect applies per request, so unconditional removeparam rules never overlap', () => {
  const { params } = compile([{ id: 'l', gate: 'ads', lines: ['*$removeparam=a', '$removeparam=b,document', '*$removeparam=c,xhr', '||x.example^$removeparam=d'] }], { extraParams: ['utm_x'] });
  const general = params.filter((r) => r.priority === PRIORITY.param);
  for (const type of ['main_frame', 'sub_frame', 'xmlhttprequest', 'image']) {
    assert.equal(general.filter((r) => r.condition.resourceTypes.includes(type)).length, 1, type);
  }
  const removed = (type) => general.find((r) => r.condition.resourceTypes.includes(type)).action.redirect.transform.queryTransform.removeParams;
  assert.deepEqual(removed('main_frame'), ['a', 'b', 'utm_x']);
  assert.deepEqual(removed('xmlhttprequest'), ['a', 'c']);
  const site = params.find((r) => r.condition.requestDomains);
  assert.ok(site.priority > PRIORITY.param);
  for (const p of ['a', 'b', 'c', 'd', 'utm_x']) assert.ok(site.action.redirect.transform.queryTransform.removeParams.includes(p), `site rule also removes ${p}`);
});

test('domain= on a navigation names the page being opened', () => {
  const [nav, rest] = net('$removeparam=x,domain=a.example').rules;
  assert.deepEqual(nav.condition, { requestDomains: ['a.example'], resourceTypes: ['main_frame'] });
  assert.deepEqual(rest.condition.initiatorDomains, ['a.example']);
});

test('hostname rules with equal conditions merge; subdomains of a listed domain are dropped', () => {
  const r = rules('||a.example^', '||b.example^', '||x.a.example^', '||c.example^$3p', '||d.example^$3p', '||a.example^');
  assert.equal(r.length, 2);
  assert.deepEqual(r.map((x) => x.condition.requestDomains).sort(), [['a.example', 'b.example'], ['c.example', 'd.example']]);
  assert.deepEqual(r.map((x) => x.id), [1, 2]);
});

test('one pattern on several sites merges into one rule', () => {
  const [r, ...rest] = rules('/ad.js$domain=a.example', '/ad.js$domain=b.example');
  assert.deepEqual([r.condition.initiatorDomains, rest.length], [['a.example', 'b.example'], 0]);
});

test('rules a broader rule already covers are dropped', () => {
  assert.equal(rules('||a.example^', '||a.example/ads/', '||cdn.a.example/x$script').length, 1);
  assert.equal(rules('||a.example^$3p', '||a.example/ads/').length, 2, 'a first-party request is not covered');
  assert.equal(rules('||a.example^$script', '||a.example/ads/').length, 2, 'other types are not covered');
  assert.equal(rules('||a.example^', '||a.example/ads$document').length, 2, 'navigations are not covered');
  assert.equal(rules('/ad.js', '/ad.js$domain=a.example').length, 1);
});

test('$badfilter cancels the matching filter, in any list', () => {
  const r = compile([
    { id: 'a', gate: 'ads', lines: ['||a.example^$third-party', '||b.example^'] },
    { id: 'b', gate: 'ads', lines: ['||a.example^$3p,badfilter'] },
  ]);
  assert.deepEqual(r.rulesets.a.map((x) => x.condition.requestDomains), [['b.example']]);
  assert.equal(r.stats.a.skipped['cancelled by $badfilter'], 1);
});

test('preprocessor follows !#if, !#else and !#include', () => {
  const text = ['a', '!#if env_mobile', 'mobile', '!#else', 'desktop', '!#endif', '!#if (env_firefox || env_chromium) && !adguard', 'both', '!#endif', '!#include sub.txt'].join('\n');
  assert.deepEqual(preprocess(text, () => 'inc\n!#if false\nno\n!#endif'), ['a', 'desktop', 'both', 'inc']);
});

test('cosmetic syntax', () => {
  assert.deepEqual(parseCosmetic('##.ad'), { exception: false, include: [], exclude: [], selector: '.ad' });
  assert.deepEqual(parseCosmetic('a.example,~b.a.example,google.*##.ad'), { exception: false, include: ['a.example', 'google.*'], exclude: ['b.a.example'], selector: '.ad' });
  assert.equal(parseCosmetic('a.example#@#.ad').exception, true);
  for (const line of ['a.example##+js(set, x, 1)', 'a.example##.ad:has-text(x)', 'a.example##^script', 'a.example#$#log 1', 'a.example##body {overflow: auto}', 'a.example##.ad:style(color: red)']) {
    assert.ok(parseCosmetic(line).skip, line);
  }
  assert.equal(parseCosmetic('||a.example^$script'), null);
  assert.equal(parseCosmetic('||a.example/##x'), null);
});

test('only selectors Chrome can bucket cheaply go to every page', () => {
  for (const s of ['.ad', '#ad', 'div.ad', '.a.b', 'a.ad[href^="https://x.example/a b"]', '#x > .ad', '.box .ad', 'ad-slot']) assert.ok(isCheapGeneric(s), s);
  for (const s of ['[data-ad]', 'a[href*="ads"]', '.ad:has(img)', '.ad:not(body)', '.a ~ .b', '.a + .b', '.a .b .c', '.x > img', '*', '.a,.b']) assert.ok(!isCheapGeneric(s), s);
});

test('generic, site-specific and excepted selectors are separated', () => {
  const c = compileCosmetic(['##.g', '##.excepted', 'x.example#@#.excepted', '~y.example##.negated', '##.gone', '#@#.gone', 'a.example,b.example##.s', 'sub.a.example#@#.s', '##[data-slow]']
    .map(parseCosmetic), { elemhide: new Set(['e.example']), generichide: new Set(['g.example']), specifichide: new Set(['s.example']) });
  assert.deepEqual(c.generic, ['.g']);
  assert.deepEqual(c.partial, ['.excepted', '.negated']);
  assert.deepEqual(c.partialExclude, ['x.example', 'y.example']);
  assert.deepEqual(c.genericExclude, ['e.example', 'g.example']);
  assert.equal(c.droppedGeneric, 1);
  assert.equal(cosmeticFor(c.specific, 'a.example').css, '.s{display:none!important}\n');
  assert.equal(cosmeticFor(c.specific, 'deep.b.example').css, '.s{display:none!important}\n', 'subdomains inherit');
  assert.equal(cosmeticFor(c.specific, 'sub.a.example').css, '', 'exception on a subdomain');
  assert.equal(cosmeticFor(c.specific, 'e.example').css, '');
  assert.equal(cosmeticFor(c.specific, 'none.example').css, '');
});

test('host lookup covers parents and entities', () => {
  const keys = keysFor('www.google.co.uk');
  for (const k of ['www.google.co.uk', 'google.co.uk', 'google.*', 'www.google.*']) assert.ok(keys.includes(k), k);
  assert.equal(cosmeticFor({ s: ['.a'], h: { 'google.*': [0] }, x: {}, off: [] }, 'constructor').css, '', 'host names cannot reach object prototypes');
});

const extended = (lines, trusted = true) => parseExtended([{ id: 'l', trusted, lines }]).found;

test(':style() and procedural filters join the per-host lookup', () => {
  const found = extended([
    'a.example##.x:style(margin-top: 0 !important)', 'a.example##.y:has-text(Ad):upward(2)', '~b.a.example,a.example##.z:remove()',
    'a.example##.plain', 'a.example,c.example##.w:matches-css(position: fixed)', 'c.example#@#.w:matches-css(position: fixed)',
    '##.generic:has-text(Ad)', 'a.example##.u:style(background: url(https://t.example/p))',
  ]);
  const specific = { s: [], h: {}, x: {}, off: [] };
  const stats = addCosmetic(specific, found.flatMap((f) => (f.cosmetic ? [f.cosmetic] : [])));
  assert.deepEqual(stats, { style: 1, procedural: 3, generic: 1, exceptions: 1 });
  const a = cosmeticFor(specific, 'a.example');
  assert.equal(a.css, '.x{margin-top: 0 !important}\n');
  assert.deepEqual(a.procedural.map((p) => [p.selector, p.tasks?.map((t) => t[0]), p.action?.[0]]), [
    ['.y', ['has-text', 'upward'], undefined], ['.z', undefined, 'remove'], ['.w', ['matches-css'], undefined],
  ]);
  assert.deepEqual(cosmeticFor(specific, 'b.a.example').procedural.map((p) => p.selector), ['.y', '.w']);
  assert.deepEqual(cosmeticFor(specific, 'c.example').procedural, [], 'exception');
  assert.ok(!JSON.stringify(specific).includes('url('), 'a style cannot load anything');
  assert.ok(unsafeStyle('background: url (x)') && unsafeStyle('a{b') && !unsafeStyle('display: block !important'));
});

test('scriptlets run only on the listed hosts, never on every page or on YouTube', async () => {
  const run = async (lines, trusted) => buildScriptlets(extended(lines, trusted).map((f) => f.scriptlet));
  const r = await run([
    'a.example,sub.a.example,youtube.com##+js(set, ads, false)', 'b.example,google.*##+js(set, ads, false)',
    'youtube.com,m.youtube.com##+js(set, x, 1)', '##+js(set, y, 1)', 'entity.*##+js(set, z, 1)', '/re[0-9]/##+js(set, z, 1)', 'a.example##+js(no-such-scriptlet)',
  ]);
  assert.deepEqual(r.hosts, { MAIN: ['a.example', 'b.example', 'entity.*', 'google.*'] });
  assert.deepEqual([r.stats.youtube, r.stats.noHost, r.stats.onlyUnmatchableHosts], [1, 1, 1]);
  assert.match(r.files.main, /entity\.\*/);
  assert.equal(r.stats.refused["Can't find"], 1);
  assert.ok(!r.files.main.includes('youtube'));
  const trustedOnly = 'a.example##+js(trusted-set, ads, 1)';
  assert.deepEqual((await run([trustedOnly], false)).hosts, {});
  assert.deepEqual((await run([trustedOnly], true)).hosts, { MAIN: ['a.example'] });
  assert.deepEqual(withoutCovered(['b.a.com', 'a.com', 'aa.com']), ['a.com', 'aa.com']);
});

test('scriptlet hosts: parents cover subdomains, and the visited list is capped', () => {
  const listed = new Set(['b.com', 'x.y.org']);
  assert.equal(covering(listed, 'a.b.com'), 'b.com');
  assert.equal(covering(listed, 'b.com'), 'b.com');
  assert.equal(covering(listed, 'ab.com'), null);
  assert.equal(covering(listed, 'y.org'), null);
  assert.equal(covering(listed, 'constructor'), null);
  assert.equal(covering(new Set(['b.*']), 'a.b.co.uk'), 'b.co.uk', 'the real name is what gets registered');
  assert.equal(covering(new Set(['b.*']), 'b'), null);
  assert.deepEqual(remember(['a', 'b', 'c'], 'a', 3), ['b', 'c', 'a']);
  assert.deepEqual(remember(['a', 'b', 'c'], 'd', 3), ['b', 'c', 'd']);
});

test('the committed rules fit the static budget and are well formed', async () => {
  const dir = new URL('../src/modules/adblock/rules/', import.meta.url);
  let total = 0, regex = 0;
  for (const f of await readdir(dir)) {
    const list = JSON.parse(await readFile(new URL(f, dir), 'utf8'));
    total += list.length;
    regex += list.filter((r) => r.condition.regexFilter).length;
    assert.equal(new Set(list.map((r) => r.id)).size, list.length, f);
  }
  assert.ok(total <= 30_000 && regex <= 1000, `${total} rules, ${regex} regex`);
});

test('the committed every-page stylesheet holds only cheap selectors', async () => {
  for (const f of ['generic.css', 'generic-some.css']) {
    const css = await readFile(new URL(`../src/modules/adblock/${f}`, import.meta.url), 'utf8');
    const selectors = css.replace(/\/\*.*?\*\//, '').split(/(?:\{display:none!important\})?,?\n/).map((s) => s.replace(/\{display:none!important\}$/, '')).filter(Boolean);
    assert.ok(selectors.length > 100, f);
    assert.deepEqual(selectors.filter((s) => !isCheapGeneric(s)), [], f);
  }
});

test('cosmetic prewarming reuses only bounded host results', () => {
  const get = hostCache({s:['.a','x'.repeat(9000)],h:{a:[0],big:[1]},x:{},off:[]},2);
  const a = get('a'), b = get('b');
  assert.match(a.css,/\.a/);
  assert.equal(b.css,'');
  assert.equal(get('a'),a);
  get('c');
  assert.notEqual(get('b'),b);
  assert.notEqual(get('big'),get('big'));
});

test('personal rules separate third-party destinations from quiet initiators and clear independently', () => {
  const options = { blockEmbedded: ['Bücher.example.', 'xn--bcher-kva.example'], quietSites: ['news.example'] };
  const rules = () => personalRules({ on: true, options });
  const [destination, quiet] = rules();
  assert.deepEqual(destination.condition, { domainType: 'thirdParty', requestDomains: ['xn--bcher-kva.example'], excludedResourceTypes: ['main_frame'] });
  assert.deepEqual(quiet.condition, { domainType: 'thirdParty', initiatorDomains: ['news.example'], resourceTypes: ['script', 'sub_frame', 'ping'] });
  assert.equal(destination.action.type, 'block');
  assert.ok(destination.priority > PRIORITY.importantRedirect && destination.priority < 1e6);
  assert.deepEqual(personalRules({ on: false, options }), []);
  options.blockEmbedded = [];
  assert.deepEqual(rules(), [quiet]);
  options.quietSites = [];
  assert.deepEqual(rules(), []);
});

test('reject ambiguous personal filters without broadening them and bound the list', () => {
  const blockEmbedded = [null, 'localhost', '127.1', '*.example', 'bad..example', 'bad.example/path', 'user@bad.example', 'bad.example:80', 'https://bad.example'];
  const rules = () => personalRules({ on: true, options: { blockEmbedded } });
  assert.deepEqual(rules(), []);
  blockEmbedded.push(...Array.from({ length: 501 }, (_, i) => 'host' + i + '.example'));
  assert.deepEqual(rules()[0].condition.requestDomains, blockEmbedded.slice(-501, -1));
});
