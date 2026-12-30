import assert from 'node:assert/strict';
import popup from './lib/popup.mjs';
/** Popup: saving settings. */
export default async (t) => {
  const { ctx, page, ext, set } = t, { KEY, stored, until, open, visible, field } = await popup(t);

  // Two quick changes, and one made by the extension itself while the popup is open, all survive.
  await field('Green outline').click(); await field('Theme').selectOption('dark');
  await until('two quick changes', (s) => s.synced.options.css === false && s.synced.options.theme === 'dark');
  await ext.evaluate(async (k) => { const o = (await chrome.storage.local.get(k))[k]; await chrome.storage.local.set({ [k]: { ...o, word: 'from elsewhere' } }); }, KEY);
  await field('Green outline').click();
  const both = await until('change from elsewhere', (s) => s.synced.options.css === true);
  assert.equal(both[KEY].word, 'from elsewhere', 'the popup overwrote a newer setting');
  assert.equal(await field('Greeting').inputValue(), 'from elsewhere', 'and shows it');
  assert.ok(!('core:pending' in (await until('mark removed', (s) => !('core:pending' in s)))));

  // Typing and then closing the popup: closing fires no change event.
  const [other] = await Promise.all([ctx.waitForEvent('page'), page.evaluate(() => { open('about:blank'); })]);
  await other.goto(ext.url()); await other.waitForTimeout(200);
  await other.getByLabel('Greeting').press('End'); await other.getByLabel('Greeting').pressSequentially(' typed'); await other.getByLabel('Extra sites, one per line').pressSequentially('a.com');
  await other.close();
  await until('typed text saved', (s) => s[KEY].word === 'from elsewhere typed' && s[KEY].sites.join() === 'a.com');
  await until('typed text applied', (s) => s.synced.options.sites.join() === 'a.com');

  await set({ sites: ['one.test','two.test'] }, { off: ['away.test','other.test'] });
  await open();
  for (const [section, value] of [['#opts', 'one.test'], ['#excluded', 'away.test']]) {
    const panel = ext.locator(section);
    const entry = panel.getByRole('listitem').filter({ hasText: value });
    assert.equal(await entry.getByText(value, { exact: true }).isVisible(), true);
    await entry.getByRole('button', { name: `Remove ${value}`, exact: true }).click();
    await until('removed ' + value, s => ![...s[KEY].sites, ...s.state.off].includes(value));
  }
  await open();
  assert.equal(await field('Extra sites, one per line').inputValue(), 'two.test');
  assert.deepEqual((await stored()).state.off, ['other.test']);

  // Out of range: explained, not saved.
  await field('Font size (px)').fill('99'); await field('Font size (px)').press('Tab');
  assert.equal(await field('Font size (px)').getAttribute('aria-invalid'), 'true');
  assert.ok(await visible('#bad-size')); assert.equal((await stored())[KEY].size, 19);
  await field('Font size (px)').fill('20'); await field('Font size (px)').press('Tab');
  await until('valid number', (s) => s.synced.options.size === 20); assert.ok(!await visible('#bad-size'));
};
