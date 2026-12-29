import assert from 'node:assert/strict';
import popup from './lib/popup.mjs';
/** Popup: failures are always shown, never silent. */
export default async (t) => {
  const { ctx, page, ext, set } = t, { stored, until, open, visible, field } = await popup(t);

  // Failures always show.
  await ext.getByRole('button', { name: 'Broken command' }).click();
  await ext.getByRole('alert').getByText('broken on purpose').waitFor({ timeout: 2000 });
  await field('Greeting').fill('fail'); await field('Greeting').press('Tab');
  await ext.getByRole('alert').getByText('sync broken on purpose').waitFor({ timeout: 2000 });
  await open(); // The unfinished sync is tried again, and reported again.
  await ext.getByRole('alert').getByText('sync broken on purpose').waitFor({ timeout: 2000 });
  await field('Greeting').fill('ok'); await field('Greeting').press('Tab');
  await until('recovered', (s) => s.synced.options.word === 'ok' && !('core:pending' in s));
  assert.ok(!await visible('#err'));
  await open(null, 'chrome.runtime.sendMessage = () => Promise.reject(new Error("Could not establish connection"))');
  await field('Green outline').click();
  await ext.getByRole('alert').getByText('Could not establish connection').waitFor({ timeout: 2000 });
  await open(null, 'chrome.storage.local.set = () => Promise.reject(new Error("disk full"))');
  const was = await field('Green outline').isChecked();
  await field('Green outline').click();
  await ext.getByRole('alert').getByText('disk full').waitFor({ timeout: 2000 });
  assert.equal(await field('Green outline').isChecked(), was, 'shows what is stored');
};
