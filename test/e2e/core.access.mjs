import assert from 'node:assert/strict';
import popup from './lib/popup.mjs';
/** Popup: optional site access and the per-site switch. */
export default async (t) => {
  const { ctx, page, ext, set } = t, { KEY, until, open, visible, field } = await popup(t);

  // Optional site access: refused, then on without access, then allowed.
  await open(null, 'chrome.permissions.request = async () => false');
  await field('Also run on other sites').click();
  await ext.getByRole('alert').getByText('not allowed').waitFor({ timeout: 2000 });
  assert.ok(!await field('Also run on other sites').isChecked()); assert.equal((await until('refusal saved', (s) => s.synced.options.wide === false))[KEY].wide, false);
  await set({ wide: true });
  await open(null, 'chrome.permissions.request = async () => { window.asked = true; return true; }');
  await ext.getByRole('button', { name: 'Allow site access' }).click();
  await ext.waitForFunction(() => window.asked);
  // The permission request starts before the popup finishes saving. Do not race the next fixture write.
  await ext.evaluate(() => navigator.locks.request("settings", () => null));

  // Per-site switch: a subdomain that is off because of its parent says so, and can be switched on.
  await set({}, { off: ['example.test'] });
  await open('https://mail.example.test/');
  assert.equal(await ext.locator('#host').textContent(), 'On for example.test');
  assert.equal(await ext.locator('#site-text').textContent(), 'Off');
  assert.ok(!await ext.locator('#site').isChecked());
  assert.ok(!await visible('#reload'));
  await ext.locator('#site').click();
  await until('parent entry removed', (s) => !s.synced.offHosts.length && !s.state.off.length);
  await ext.locator('#site').click();
  await until('this site only', (s) => s.state.off.join() === 'mail.example.test');
  await ext.getByRole('button', { name: 'Reload', exact: true }).waitFor();
  assert.ok(await ext.getByText('Reload this page to apply.').isVisible());
  await open('https://www.gov.uk/');
  await ext.locator('#site').click();
  await until('not the whole registry', (s) => s.state.off.includes('www.gov.uk') && !s.state.off.includes('gov.uk'));
  await open('https://www.example.test/');
  await ext.locator('#site').click();
  await until('without www', (s) => s.state.off.includes('example.test'));
};
