<img src="src/modules/adblock/icons/128.png" width="64" alt="">

# Ad & Tracker Blocker

Blocks ads, trackers, ad pop-ups and malware sites, hides leftover ad boxes and strips tracking codes. Uses the uBlock Origin lists.
Use the popup settings to keep pop-ups open for a specific opener and destination. Remove the exception to resume blocking.


A Manifest V3 extension for Microsoft Edge, Chrome and other Chromium browsers. Plain JavaScript, nothing loaded from the network at run time as code, no analytics.

## Install

```
npm ci
npm run build
```

Open `edge://extensions` (or `chrome://extensions`), turn on Developer mode, choose **Load unpacked** and pick `dist/adblock`. After a rebuild, press Reload there.

## Settings

In the toolbar popup, which also has a switch for the whole extension and one per site.

| Setting | Default |
| --- | --- |
| Block ads | on |
| Block trackers | on |
| Close ad pop-ups | on |
| Block sites known for malware and scams | on |
| Hide leftover ad boxes | on |
| Strip tracking parameters from addresses | on |
| Neutralise ad scripts on sites that need it | on |
| Send Global Privacy Control (makes pages a little slower) | off |
| Block third-party requests to these domains, not direct visits (one domain per line, includes subdomains, max 500) | empty |
| Quiet sites: block third-party scripts, frames and pings requested by these domains (one per line, includes subdomains, max 500) | empty |

## Access it asks for

- Permissions: `storage`, `scripting`, `activeTab`, `webNavigation`, `declarativeNetRequest`
- Sites: `<all_urls>`

## Develop

- `src/modules/adblock`: this extension. `module.js` declares its settings, scripts and permissions.
- `src/core`, `src/popup`: settings, script registration and the popup, shared with sibling extensions at build time only.
- `npm test` runs the unit tests, `npm run e2e` builds and runs the browser tests (first time: `npx playwright install chromium`).


## Licence

GPL-3.0, see [LICENSE](LICENSE). It contains code from uBlock Origin: [NOTICE](src/modules/adblock/NOTICE.md), [LICENSES](src/modules/adblock/LICENSES.md).
