// Not shipped: uses every core feature, so the core can be tested without borrowing a real module.
export default {
  id: 'core', name: 'Core fixture', description: 'Exercises every feature of the shared core.', replaces: [],
  options: [
    { key: 'css', type: 'bool', label: 'Green outline', default: true },
    { key: 'wide', type: 'bool', label: 'Also run on other sites', default: false },
    { key: 'size', type: 'number', label: 'Font size (px)', default: 19, min: 12, max: 32, step: 1 },
    { key: 'theme', type: 'select', label: 'Theme', default: 'system', choices: ['system', 'light', 'dark'] },
    { key: 'word', type: 'text', label: 'Greeting', default: 'hello' },
    { key: 'sites', type: 'list', label: 'Extra sites, one per line', default: [] },
  ],
  scripts: [
    { matches: ['*://*.example.test/*', '*://frame.test/*', 'http://127.0.0.1/*', 'http://[::1]/*'], js: 'content.js', allFrames: true },
    { matches: ['*://*.example.test/*'], css: 'style.css', when: 'css' },
    { matches: ['<all_urls>'], js: 'wide.js', when: 'wide', optional: true },
  ],
  commands: [{ name: 'mark', label: 'Mark this page' }, { name: 'broken', label: 'Broken command' }],
  menus: [{ name: 'mark', label: 'Mark', contexts: ['page'] }],
  omnibox: 'zz',
  permissions: ['tabs'], // The tests open the popup as a tab, which grants no activeTab.
  rulesets: [{ id: 'ads', path: 'rules.json' }],
};
