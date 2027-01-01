// Builds every src/modules/<id> into its own standalone unpacked MV3 extension at dist/<id>.
// They share source code (core, popup) at build time only; nothing is shared once installed.
import { build } from 'esbuild';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src'), dist = path.join(root, 'dist'), modDir = path.join(src, 'modules');

export async function loadModules(from = modDir) {
  const ids = (await readdir(from)).filter((d) => existsSync(path.join(from, d, 'module.js'))).sort();
  return Promise.all(ids.map(async (id) => {
    const m = (await import(pathToFileURL(path.join(from, id, 'module.js')))).default;
    if (m.id !== id) throw new Error(`${id}/module.js has id "${m.id}"; it must be the folder name`);
    return m;
  }));
}

/** The manifest asks only for what this one extension uses. */
export function manifestFor(m, version, icons, hasLocales = false) {
  const hosts = [...new Set([...(m.scripts ?? []).filter((s) => !s.optional).flatMap((s) => s.matches), ...(m.hosts ?? [])])];
  const optional = hosts.includes('<all_urls>') ? [] : [...new Set((m.scripts ?? []).filter((s) => s.optional).flatMap((s) => s.matches))].filter((h) => !hosts.includes(h));
  const commands = Object.fromEntries((m.commands ?? []).map((c) => [`${m.id}:${c.name}`, { description: c.label, ...(c.key && { suggested_key: { default: c.key } }) }]));
  const permissions = new Set(['storage', ...(m.scripts?.length || m.injectables?.length ? ['scripting', 'activeTab'] : []), ...(m.permissions ?? [])]);
  // activeTab lets the popup see which site it is on, for the per-site switch.
  if (m.rulesets || m.ruleBase) permissions.add('declarativeNetRequest').add('activeTab');
  if (m.menus) permissions.add('contextMenus');
  const name = hasLocales ? '__MSG_extName__' : m.name;
  const description = hasLocales ? '__MSG_extDescription__' : m.description;
  return {
    manifest_version: 3, ...(hasLocales && { default_locale: 'en' }), name, version, minimum_chrome_version: '130', description,
    ...(icons && { icons }),
    permissions: [...permissions],
    ...(hosts.length && { host_permissions: hosts.includes('<all_urls>') ? ['<all_urls>'] : hosts }),
    ...(optional.length && { optional_host_permissions: optional }),
    background: { service_worker: 'core/background.js', type: 'module' },
    action: { default_popup: 'popup/popup.html', default_title: name, ...(icons && { default_icon: icons }) },
    ...(m.commands && { commands }),
    ...(m.omnibox && { omnibox: { keyword: m.omnibox } }),
    ...(m.rulesets && { declarative_net_request: { rule_resources: m.rulesets.map((r) => ({ id: `${m.id}.${r.id}`, enabled: false, path: `modules/${m.id}/${r.path}` })) } }),
    ...(m.webAccessible && { web_accessible_resources: m.webAccessible }),
  };
}

async function buildOne(m, version, from, outRoot) {
  const out = path.join(outRoot, m.id), dir = path.join(from, m.id), to = path.join(out, 'modules', m.id);
  await mkdir(to, { recursive: true });
  const hasBg = existsSync(path.join(dir, 'background.js'));
  // Leave build-only metadata and unused registration data out of runtime bundles.
  const { id, name, options, description, commands, scripts, menus, rulesets } = m;
  const popup = { id, name, options, description, commands: commands?.map(({name,label}) => ({name,label})),
    scripts: scripts?.filter(s => s.optional).map(({matches,when,optional}) => ({matches,when,optional})) };
  const worker = { id, name, menus, scripts, commands: !!commands, omnibox: !!m.omnibox,
    options: options?.map(({key,type,default:d,choices}) => ({key,type,default:d,choices})),
    rulesets: rulesets?.map(({id,when}) => ({id,when})) };
  const virtual = {
    name: 'virtual',
    setup(b) {
      b.onResolve({ filter: /^virtual:/ }, (a) => ({ path: a.path, namespace: 'v' }));
      b.onLoad({ filter: /.*/, namespace: 'v' }, (a) => ({
        resolveDir: src, loader: 'js',
        contents: a.path === 'virtual:module' ? `export default ${JSON.stringify(worker)}`
          : a.path === 'virtual:popup' ? `export default ${JSON.stringify(popup)}`
          : hasBg ? `export { default } from ${JSON.stringify(path.join(dir, 'background.js'))}` : 'export default {}',
      }));
    },
  };
  const common = { bundle: true, minify: true, target: 'chrome130', logLevel: 'warning', plugins: [virtual], outdir: out };
  const entry = (f) => ({ in: path.join(dir, f), out: `modules/${m.id}/${f.replace(/\.\w+$/, '')}` });
  const files = [...new Set([...(m.scripts ?? []).flatMap((s) => [s.js, s.css]), ...(m.injectables ?? [])].filter(Boolean))];
  if (files.length) await build({ ...common, format: 'iife', entryPoints: files.map(entry) });
  const pages = m.pages ?? [];
  await build({ ...common, format: 'esm', entryPoints: [
    { in: path.join(src, 'core/background.js'), out: 'core/background' }, { in: path.join(src, 'popup/popup.js'), out: 'popup/popup' },
    ...pages.map((p) => `${p}.js`).filter((f) => existsSync(path.join(dir, f))).map(entry),
  ] });
  await cp(path.join(src, 'popup/popup.html'), path.join(out, 'popup/popup.html'));
  for (const f of [...pages.map((p) => `${p}.html`), ...(m.rulesets ?? []).map((r) => r.path)]) await cp(path.join(dir, f), path.join(to, f));
  if (existsSync(path.join(dir, 'static'))) await cp(path.join(dir, 'static'), path.join(to, 'static'), { recursive: true });
  if (m.id === 'adblock') {
    for (const file of ['NOTICE.md', 'LICENSES.md', 'build-report.json']) await cp(path.join(dir, file), path.join(to, file));
  }
  let icons;
  if (existsSync(path.join(dir, 'icons'))) { // Drawn by scripts/build-icons.mjs.
    await cp(path.join(dir, 'icons'), path.join(out, 'icons'), { recursive: true });
    icons = Object.fromEntries([16, 32, 48, 128].map((s) => [s, `icons/${s}.png`]));
  }
  const hasLocales = existsSync(path.join(dir, '_locales'));
  if (hasLocales) await cp(path.join(dir, '_locales'), path.join(out, '_locales'), { recursive: true });
  await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifestFor(m, version, icons, hasLocales), null, 2));
  return Promise.all(files.map(async (f) => [`${m.id}/${f}`, (await stat(path.join(to, f))).size]));
}

/** Builds aside and swaps in only when everything succeeded: the browser runs these folders, so a failed build must not take them away. */
export async function main({ from = modDir, to = dist, version } = {}) {
  version ??= JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
  const mods = await loadModules(from), next = path.join(to, '.next');
  await rm(next, { recursive: true, force: true });
  try {
    const sizes = (await Promise.all(mods.map((m) => buildOne(m, version, from, next)))).flat();
    for (const d of await readdir(to)) if (d !== '.next') await rm(path.join(to, d), { recursive: true, force: true });
    for (const m of mods) await rename(path.join(next, m.id), path.join(to, m.id));
    return { mods, sizes };
  } finally { await rm(next, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { mods, sizes } = await main();
  console.log(`built ${mods.length} extensions: ${mods.map((m) => m.id).join(', ')}`);
  for (const [f, s] of sizes) console.log(String(s).padStart(8), f);
}
