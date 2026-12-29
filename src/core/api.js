// Helpers for background.js files.
/** Replace this module's dynamic network rules. Each module owns ids [base, base + 999]. Rule ids are assigned here. */
export async function setRules(base, rules) {
  if (rules.length > 1000) throw new Error('too many rules');
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: old.map((r) => r.id).filter((i) => i >= base && i < base + 1000),
    addRules: rules.map((r, i) => ({ priority: 1, ...r, id: base + i })),
  });
}
/** Inject an on-demand script (listed in `injectables`) into a tab. */
export const inject = (tab, id, file, extra) =>
  chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [`modules/${id}/${file}`], ...extra });
