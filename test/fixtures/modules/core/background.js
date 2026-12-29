const count = async (key) => { const { [key]: n = 0 } = await chrome.storage.session.get(key); await chrome.storage.session.set({ [key]: n + 1 }); };
export default {
  messages: { echo: (data, { options }) => ({ data, options }) },
  commands: {
    async mark(tab) { await count('commands'); await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { document.documentElement.dataset.marked = '1'; } }); },
    broken() { throw new Error('broken on purpose'); },
  },
  menus: { mark: () => count('menus') },
  omnibox: () => count('omnibox'),
  async onSync({ on, options, offHosts }) {
    await chrome.storage.session.set({ synced: { on, options, offHosts } });
    if (options.word === 'fail') throw new Error('sync broken on purpose');
  },
};
