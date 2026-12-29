// Runs uBlock Origin's procedural filterer (`:has-text()`, `:upward()`, `:matches-css()` …). Injected by the
// background worker only into pages whose host has such a filter.
import './vendor/ublock/platform/mv3/extension/js/scripting/css-procedural-api.js';

// Its stylesheets are constructed here, so nothing has to be messaged back to the worker.
self.cssAPI ??= {
  insert(css) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets.push(sheet);
  },
};

self.edgekitProcedural = (filters) => {
  const api = new self.ProceduralFiltererAPI();
  const start = () => {
    const css = filters.filter((f) => f.cssable);
    if (css.length) api.addDeclaratives(css);
    const rest = filters.filter((f) => !f.cssable);
    if (rest.length) api.addProcedurals(rest);
  };
  // The filterer watches the tree from here on; wait only for the document element to have content.
  if (document.body) start();
  else addEventListener('DOMContentLoaded', start, { once: true });
};
