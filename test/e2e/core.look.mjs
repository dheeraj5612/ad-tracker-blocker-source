import assert from 'node:assert/strict';
import popup from './lib/popup.mjs';
/** Popup: keyboard, names, contrast, zoom. */
export default async (t) => {
  const { ctx, page, ext, set } = t, { until, open, visible } = await popup(t);

  // Keyboard only: every control is reached, named, and shows focus; the switch works with Space.
  await set(); await open();
  const names = [];
  await ext.evaluate(() => document.activeElement?.blur?.());
  for (let i = 0; i < 11; i++) {
    await ext.keyboard.press('Tab');
    names.push(await ext.evaluate(() => {
      const e = document.activeElement;
      if (e === document.body) return null;
      const labelledBy = e.getAttribute('aria-labelledby');
      const name = e.getAttribute('aria-label') ?? document.getElementById(labelledBy)?.innerText
        ?? e.labels?.[0]?.innerText ?? e.innerText;
      return [name.trim().split('\n')[0], e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none'].join();
    }));
  }
  assert.deepEqual(names.filter(Boolean).slice(0, 10), ['Core fixture', 'Mark this page', 'Broken command', 'On for example.test', 'Green outline', 'Also run on other sites', 'Font size (px)', 'Theme', 'Greeting', 'Extra sites, one per line'].map((n) => `${n},true`));
  const master = ext.getByRole('switch', { name: 'Core fixture', exact: true });
  assert.match(await master.getAttribute('aria-describedby'), /(?:^|\s)scope(?:\s|$)/);
  assert.equal(await ext.locator('#scope').innerText(), 'On all sites');
  assert.equal(await ext.locator('#on-text').innerText(), 'On');
  await master.focus();
  await ext.keyboard.press('Space');
  await until('switched off by keyboard', (s) => s.synced.on === false);
  assert.equal(await ext.locator('#on-text').innerText(), 'Off');
  assert.ok(await ext.getByRole('button', { name: 'Mark this page' }).isDisabled(), 'a command that would do nothing is not offered');

  // Contrast in both schemes, and no sideways scrolling at 200% zoom (the popup is at most 800 x 600 real pixels, so 400 x 300 here) or narrower.
  await set({ wide: true }); await open();
  for (const colorScheme of ['light', 'dark']) {
    await ext.emulateMedia({ colorScheme });
    await ext.evaluate(() => { document.querySelector('#err').hidden = false; document.querySelector('#err').textContent = 'x'; });
    const low = await ext.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (...layers) => { for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = (v) => { const [r, g, b] = v.map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const canvas = getComputedStyle(document.body).backgroundColor, bad = [];
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      for (const e of document.querySelectorAll('h1,h2,p,span,button,select,input,textarea,#err')) {
        if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.disabled) continue;
        const layers = [];
        for (let node = e; node && node !== document.body; node = node.parentElement) {
          layers.unshift(getComputedStyle(node).backgroundColor);
        }
        const style = getComputedStyle(e);
        const a = lum(rgb(canvas, ...layers)), t = lum(rgb(canvas, ...layers, style.color));
        if (e.type !== 'checkbox' && ratio(a, t) < 4.5) bad.push([e.tagName, e.id, e.className, ratio(a, t)]);
        if (e.getAttribute('role') === 'switch') {
          const backdrop = lum(rgb(canvas, ...layers.slice(0, -1)));
          const edge = lum(rgb(canvas, ...layers, style.borderTopColor));
          const thumb = lum(rgb(canvas, ...layers, getComputedStyle(e, '::before').backgroundColor));
          if (ratio(backdrop, edge) < 3 || ratio(a, thumb) < 3) bad.push(['switch', e.id]);
        }
      }
      return bad;
    });
    assert.deepEqual(low, [], colorScheme);
  }
  for (const width of [400, 340, 240]) {
    await ext.setViewportSize({ width, height: 300 });
    assert.ok(await ext.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} px`);
    await ext.getByLabel('Extra sites, one per line').scrollIntoViewIfNeeded();
    assert.ok(await visible('header'));
    const header = await ext.locator('header').boundingBox();
    assert.ok(header.y >= 0 && header.y + header.height <= 300, `pinned header at ${width} px`);
  }
};
