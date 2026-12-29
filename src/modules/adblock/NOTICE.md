# Third-party code in `adblock`

**This extension as a whole is licensed under the GNU GPL, version 3.** It includes GPL-3.0 code from uBlock
Origin, so anything built into `dist/adblock` (the shared core and popup sources included) may only be passed on
under those terms, with the licence text (`static/LICENSE.txt`, shipped in the extension) and the source.
No other module in this repository contains third-party code, and none of this may move to `src/core`,
`src/popup` or another module.

## uBlock Origin

- Source: https://github.com/gorhill/uBlock
- Version: tag `1.78.2`, commit `6e0acf8de00de87d8982f14ae58a4fdcab258b19`
- Copyright (C) 2014-present Raymond Hill and contributors. GPL-3.0-or-later. Headers are kept in each file.

Files under `vendor/ublock/`, at their paths in the uBlock repository, **all unmodified**:

| Files | Used for |
|---|---|
| `src/js/static-filtering-parser.js`, `arglist-parser.js`, `jsonpath.js` | build time: parsing scriptlet, `:style()` and procedural filters |
| `src/js/make-scriptlets.js`, `make-utils.js`, `regex-analyzer.js`, `safe-replace.js`, `scriptlet*.template.js` | build time: compiling scriptlet filters into `static/scriptlets-*.js` |
| `src/js/resources/*.js`, `src/js/urlskip.js` | the scriptlets themselves; those in use are written into `static/scriptlets-*.js` |
| `src/js/redirect-resources.js` | build time: the names filters use for the stand-ins |
| `src/web_accessible_resources/*` | run time: the stand-ins (working substitutes for blocked scripts, and empty files); those in use are copied to `static/standins/` |
| `platform/mv3/extension/js/scripting/css-procedural-api.js` | run time: the procedural filterer, bundled into `procedural.js` |

How the shipped output differs from uBlock Origin Lite's:

- `static/scriptlets-{main,isolated}.js` are uBlock's templates and functions, minified, registered only for
  the listed sites visited since the browser started. Filters for every site, regexes, ancestors and YouTube hosts
  are left out. Each file is wrapped so that a second run in the same document does nothing.
- Left out of `src/web_accessible_resources`: the pages of uBlock's own interface (`click2load`, `dom-inspector`, `epicker-ui`).
- `procedural.js` gives the filterer a local `cssAPI` that builds constructed stylesheets instead of messaging
  the worker.

The code was checked for outbound requests, telemetry and remote code: it has none. Some scriptlets wrap the
page's own `fetch`, `XMLHttpRequest`, `eval` or storage, which is what they are for.

## css-tree

`vendor/ublock/src/lib/csstree/` is css-tree 3.2.1 as uBlock ships it (MIT, Copyright (C) 2016-2026 Roman Dvornov,
licence in that folder). The parser uses it at build time only; it is not part of the extension.

## Filter lists

See `LICENSES.md`.
