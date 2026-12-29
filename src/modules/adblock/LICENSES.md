# Filter list licences

The files below are derived from third-party filter lists. `scripts/build-rules.mjs` downloads the lists and
compiles them; the output is a modified form (translated to declarativeNetRequest rules and CSS, merged,
de-duplicated, with unsupported filters left out). `build-report.json` records the list versions and date.

| Derived files | Source | Authors | Licence |
|---|---|---|---|
| `rules/easylist.json` | [EasyList](https://easylist.to/) | The EasyList authors (https://easylist.to/) | GPL-3.0-or-later, or CC BY-SA 3.0 Unported or later |
| `rules/easyprivacy.json` | [EasyPrivacy](https://easylist.to/) | The EasyList authors (https://easylist.to/) | GPL-3.0-or-later, or CC BY-SA 3.0 Unported or later |
| `rules/ublock-*.json`, `rules/badware.json` | [uBlock filters, Privacy, Unbreak, Quick fixes, uBO Lite filters, Badware risks](https://github.com/uBlockOrigin/uAssets) | The uBlock Origin filter list maintainers (uAssets contributors) | GPL-3.0 |
| `rules/params.json`, `generic.css`, `generic-some.css`, `hosts.json`, `static/cosmetic.json`, `static/popups.json`, `static/scriptlets*` | a combination of all of the above | as above | GPL-3.0 |

- Not used: Peter Lowe's list, which uBlock Origin also enables. Its licence forbids any use that makes money, which the GPL does not allow to be added.
- EasyList licence statement: https://easylist.to/pages/licence.html
- uAssets licence: https://github.com/uBlockOrigin/uAssets/blob/master/LICENSE
- GPL-3.0 text: https://www.gnu.org/licenses/gpl-3.0.txt
- CC BY-SA 3.0 text: https://creativecommons.org/licenses/by-sa/3.0/legalcode

`rules/gpc.json`, the list of common tracking parameters in `scripts/build-rules.mjs` and the program code outside
`vendor/` are written for this repository. Third-party program code, and what it means for the licence of the whole
extension, is described in `NOTICE.md`.

Before this extension is distributed to anyone else, these terms need attention: it must be passed on under
GPL-3.0 with these notices and the licence text, and its source (including the compiler, `vendor/` and the public
lists) kept available.
