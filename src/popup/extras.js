import { segments } from '../core/words.js';

const sample = 'A quiet morning is a good time to begin.';
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const field = (input) => input?.closest('[data-key], .field');

export function extras({ m, el, $, renders, change, get }) {
  const input = (key) => $(`opt-${key}`);
  const panel = (key) => field(input(key));
  const opts = () => get().opts;
  const listen = (keys, fn) => {
    for (const key of keys) {
      input(key)?.addEventListener('input', fn);
      input(key)?.addEventListener('change', fn);
    }
    renders.push(fn);
  };
  const value = (key) => {
    const target = input(key);
    if (target?.type === 'checkbox') return target.checked;
    if (target?.type === 'number') return Number.isFinite(target.valueAsNumber) && target.validity.valid ? target.valueAsNumber : opts()[key];
    return target?.value || opts()[key];
  };
  const button = (textContent, onclick, ariaLabel = textContent) => el('button', { type: 'button', textContent, onclick, ariaLabel });
  const advanced = (target, title) => {
    const detail = el('details', {}, el('summary', { textContent: title }), ...[...target.childNodes]);
    target.append(detail);
  };
  const preview = (key) => {
    const text = el('p', { textContent: sample });
    text.style.cssText = 'padding:8px 12px;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere';
    panel(key)?.before(el('div', { className: 'field' }, el('p', { textContent: 'Preview', className: 'dim' }), text));
    return text;
  };
  const label = (target, textContent) => el('label', { htmlFor: target.id, textContent });

  if (m.id === 'bionic') {
    const text = preview('strength');
    listen(['strength', 'minimum', 'interval', 'anchors', 'weight'], () => {
      let eligible = 0;
      const pieces = sample.split(/(\p{L}+)/u).map((word) => {
        if (!/^\p{L}+$/.test(word) || word.length < value('minimum')) return word;
        const anchor = value('anchors') && word.length >= 8;
        if (eligible++ % value('interval') && !anchor) return word;
        const percent = value('strength') + (anchor ? 15 : 0);
        const end = Math.max(1, Math.round(word.length * percent / 100));
        const bold = el('b', { textContent: word.slice(0, end) });
        bold.style.fontWeight = { light: 550, medium: 650, heavy: 800 }[value('weight')] ?? 650;
        return el('span', {}, bold, word.slice(end));
      });
      text.replaceChildren(...pieces);
    });
  }

  if (m.id === 'reader' || m.id === 'hn') {
    const reader = m.id === 'reader';
    const text = preview(reader ? 'fontSize' : 'font');
    listen(['font', 'fontSize', 'size', 'width', 'lineHeight', 'bold', 'strength', 'theme'], () => {
      text.style.fontFamily = value('font') === 'serif' ? 'ui-serif, Georgia, Cambria, serif' : 'system-ui, sans-serif';
      text.style.fontSize = `${reader ? value('fontSize') : ({ small: 14, medium: 16, large: 18 }[value('size')] ?? 16)}px`;
      text.style.lineHeight = reader ? value('lineHeight') : '';
      text.style.maxWidth = reader ? `${Math.round(value('width') / 2)}ch`
        : ({ narrow: '28ch', medium: '34ch', wide: '40ch' }[value('width')] ?? '');
      text.style.background = ({ light: '#fff', sepia: '#f5ecda', dark: '#212124' })[value('theme')] ?? '';
      text.style.color = ({ light: '#222', sepia: '#342818', dark: '#f3f3f3' })[value('theme')] ?? '';
      if (!reader) return;
      const bold = value('bold');
      const strength = panel('strength');
      if (strength) strength.hidden = !bold;
      text.replaceChildren(...(bold ? [...segments(sample, value('strength'))].map(([mark, part]) =>
        mark ? el('b', { textContent: part }) : part) : [sample]));
    });
    if (reader) {
      for (const key of ['fontSize', 'width', 'lineHeight']) {
        const target = input(key);
        if (target?.type !== 'number') continue;
        const name = m.options.find((option) => option.key === key).label;
        const bump = (method) => {
          if (!target.value) target.value = opts()[key];
          target[method]();
          target.dispatchEvent(new Event('change', { bubbles: true }));
        };
        panel(key)?.append(el('div', { className: 'actions' }, button('−', () => bump('stepDown'), `Decrease ${name}`),
          button('+', () => bump('stepUp'), `Increase ${name}`)));
      }
    }
  }

  if (m.id === 'dark') {
    const keys = ['brightness', 'contrast', 'warmth'];
    const text = preview('brightness');
    for (const key of keys) {
      const target = input(key);
      if (target?.type !== 'number') continue;
      const range = el('input', { type: 'range', min: target.min, max: target.max, step: target.step === 'any' ? '1' : target.step || '1', ariaLabel: `${key} (percent)` });
      range.style.cssText = 'width:100%;min-width:0;accent-color:var(--accent)';
      const update = (type) => {
        target.value = range.value;
        target.dispatchEvent(new Event(type, { bubbles: true }));
      };
      range.oninput = () => update('input');
      range.onchange = () => update('change');
      listen([key], () => {
        range.value = value(key);
        range.setAttribute('aria-valuetext', `${range.value}%`);
      });
      panel(key)?.firstElementChild?.after(range);
    }
    const reset = () => change(() => {
      for (const key of keys) {
        const target = input(key);
        const original = m.options.find((option) => option.key === key).default;
        opts()[key] = original;
        if (target) target.value = original;
      }
    });
    panel('warmth')?.append(button('Reset adjustments', reset));
    listen([...keys, 'scope', 'palette'], () => {
      const sites = panel('sites');
      if (sites) sites.hidden = value('scope') === 'all';
      const brightness = value('brightness') / 100;
      const contrast = value('contrast') / 100;
      const warmth = value('warmth') / 100;
      const grayscale = value('palette') === 'grayscale';
      const lightness = (base) => Math.max(0, Math.min(1, 0.55 + (base * brightness - 0.55) * contrast));
      text.style.background = `oklab(${lightness(0.215)} ${grayscale ? 0 : warmth * 0.008} ${grayscale ? 0 : warmth * 0.015})`;
      text.style.color = `oklab(${lightness(0.85)} 0 ${grayscale ? 0 : warmth * 0.035})`;
    });
  }

  if (m.id === 'focus') {
    const schedule = panel('schedule');
    const allowance = panel('allowance');
    listen(['mode'], () => {
      if (schedule) schedule.hidden = value('mode') !== 'schedule';
      if (allowance) allowance.hidden = value('mode') !== 'allowance';
    });
    const strict = panel('strict');
    if (strict) {
      const note = el('p', { className: 'dim', hidden: true });
      let until = 0;
      const paint = () => {
        const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        note.hidden = !seconds;
        if (seconds) note.textContent = `Previous limits remain for ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.`;
      };
      const read = (run) => { until = Math.max(0, ...(run?.held ?? []).map((hold) => hold.until)); paint(); };
      const changed = (changes, area) => {
        if (area === 'local' && changes['focus:run']) read(changes['focus:run'].newValue);
      };
      strict.append(note);
      chrome.storage.local.get('focus:run').then((result) => read(result['focus:run'])).catch(() => {});
      chrome.storage.onChanged.addListener(changed);
      const timer = setInterval(paint, 1000);
      addEventListener('pagehide', () => {
        clearInterval(timer);
        chrome.storage.onChanged.removeListener(changed);
      }, { once: true });
    }
    if (schedule) {
      advanced(schedule, 'Advanced schedule entry');
      const raw = input('schedule');
      const validateBulk = (save) => {
        const lines = raw.value.split('\n').map((line) => line.trim()).filter(Boolean);
        const invalid = lines.findIndex((line) => {
          if (opts().schedule.includes(line)) return false;
          const match = line.toLowerCase().replace(/\s*[-–—]\s*/g, '-').replace(/\s*,\s*/g, ',')
            .match(/^(?:([a-z,-]+)\s+)?(\d{1,2}):(\d\d)-(\d{1,2}):(\d\d)$/);
          if (!match) return true;
          const [, which, fromHour, fromMinute, toHour, toMinute] = match;
          const time = (h, min) => Number(h) === 24 ? Number(min) === 0 : Number(h) < 24 && Number(min) < 60;
          return !time(fromHour, fromMinute) || !time(toHour, toMinute) ||
            Boolean(which && which !== 'daily' && which.split(',').some((part) =>
              part.split('-').length > 2 || part.split('-').some((day) =>
                !days.some((short) => short.toLowerCase() === day.slice(0, 3)))));
        });
        raw.setCustomValidity(invalid < 0 ? '' : `Check the day and times in schedule entry ${invalid + 1}.`);
        save?.call(raw);
      };
      const originalInput = raw.oninput;
      const originalChange = raw.onchange;
      raw.oninput = () => validateBulk(originalInput);
      raw.onchange = () => validateBulk(originalChange);
      const start = el('input', { id: 'schedule-start', type: 'time', required: true, value: '09:00' });
      const end = el('input', { id: 'schedule-end', type: 'time', required: true, value: '17:00' });
      const picked = new Set();
      const dayButtons = days.map((day) => {
        const key = button(day, () => {
          if (picked.has(day)) picked.delete(day);
          else picked.add(day);
          key.setAttribute('aria-pressed', String(picked.has(day)));
          key.style.fontWeight = picked.has(day) ? 'bold' : '';
        });
        key.setAttribute('aria-pressed', 'false');
        return key;
      });
      const hint = el('p', { className: 'dim' });
      const paint = () => { hint.textContent = start.value === end.value ? 'Matching times span 24 hours.'
        : start.value > end.value ? 'Ends the following day.' : 'Times use your local time zone.'; };
      start.oninput = paint;
      end.oninput = paint;
      paint();
      const error = el('p', { className: 'bad', role: 'alert', hidden: true });
      const form = el('form', { onsubmit: (event) => {
        event.preventDefault();
        error.hidden = Boolean(picked.size);
        if (!picked.size) { error.textContent = 'Choose at least one day.'; dayButtons[0].focus(); return; }
        const window = `${days.filter((day) => picked.has(day)).join(',').toLowerCase()} ${start.value}-${end.value}`;
        change(() => { opts().schedule = [...new Set([...opts().schedule, window])]; });
      } }, el('div', { className: 'actions' }, ...dayButtons), label(start, 'Start time'), start,
      label(end, 'End time'), end, hint, error, el('button', { type: 'submit', textContent: 'Add time window' }));
      const list = el('ul');
      let recent;
      renders.push(() => {
        const current = opts().schedule;
        const signature = JSON.stringify(current);
        if (signature === recent) return;
        recent = signature;
        const active = list.contains(document.activeElement);
        list.replaceChildren(...current.map((time) => el('li', {}, time, ' ', button('Remove',
          () => change(() => { opts().schedule = opts().schedule.filter((entry) => entry !== time); }), `Remove ${time}`))));
        list.hidden = !current.length;
        if (active) dayButtons[0].focus();
      });
      schedule.prepend(list, form);
    }
  }

  if (m.id === 'reddit') {
    panel('keys')?.after(el('details', {}, el('summary', { textContent: '? Keyboard reference' }),
      el('ul', {}, ...[
        ['J / K', 'Next or previous post'], ['O', 'Open post'], ['C', 'Open comments'], ['X', 'Toggle media (Old Reddit)'],
        ['N / P', 'Next or previous author'], ['Shift + N / P', 'Jump to tagged author'], ['B', 'Return before tagged jumps'],
        ['Esc', 'Clear comment selection'],
      ].map(([key, action]) => {
        const cap = el('kbd', { textContent: key });
        cap.style.cssText = 'border:1px solid var(--line);border-radius:4px;padding:2px 4px';
        return el('li', {}, cap, ` ${action}`);
      }))));
    const layout = el('p', { className: 'dim' });
    panel('expandos')?.append(layout);
    renders.push(() => {
      let host;
      try { host = new URL(get().tab?.url).hostname; } catch { host = ''; }
      layout.textContent = host === 'old.reddit.com' ? 'Old Reddit only · Applies on this page'
        : 'Old Reddit only · Does not apply on this page';
    });
    const tags = panel('tags');
    if (!tags) return;
    advanced(tags, 'Advanced bulk tag entry');
    const user = el('input', { id: 'tag-user', required: true, placeholder: 'u/sample-user' });
    const name = el('input', { id: 'tag-name', required: true });
    const note = el('p', { className: 'bad', role: 'alert', hidden: true });
    const submit = el('button', { type: 'submit', textContent: 'Add tag' });
    const cancel = button('Cancel edit', () => reset());
    cancel.hidden = true;
    let editing;
    const reset = () => {
      editing = undefined;
      user.value = '';
      name.value = '';
      note.hidden = true;
      submit.textContent = 'Add tag';
      cancel.hidden = true;
      user.focus();
    };
    const parseTag = (entry) => entry.trim().match(/^(?:\/?u\/)?([\w-]+)\s*[: ]\s*(.+)$/i)?.slice(1);
    const key = (entry) => parseTag(entry)?.[0].toLowerCase();
    const form = el('form', { onsubmit: async (event) => {
      event.preventDefault();
      const account = user.value.trim().replace(/^\/?u\//i, '');
      const tag = name.value.trim();
      if (!/^[\w-]+$/.test(account) || !tag) {
        note.hidden = false;
        note.textContent = 'Enter a Reddit username and a tag.';
        return;
      }
      const old = editing;
      if (await change(() => {
        const current = opts().tags.filter((entry) => (!old || key(entry) !== old) && key(entry) !== account.toLowerCase());
        opts().tags = [...current, `${account}: ${tag}`];
      })) reset();
    } }, label(user, 'Username'), user, label(name, 'Tag'), name, note,
    el('div', { className: 'actions' }, submit, cancel));
    const list = el('ul');
    let recent;
    renders.push(() => {
      const signature = JSON.stringify(opts().tags);
      if (signature === recent) return;
      recent = signature;
      const active = list.contains(document.activeElement);
      const entries = new Map(opts().tags.flatMap((entry) => {
        const parsed = parseTag(entry);
        return parsed ? [[parsed[0].toLowerCase(), parsed[1]]] : [];
      }));
      list.replaceChildren(...[...entries].map(([account, tag]) => el('li', {}, `u/${account}: ${tag}`,
        el('div', { className: 'actions' },
          button('Edit', () => {
            editing = account;
            user.value = account;
            name.value = tag;
            submit.textContent = 'Save tag';
            note.hidden = true;
            cancel.hidden = false;
            name.focus();
          }, `Edit tag for ${account}`),
          button('Remove', () => change(() => {
            opts().tags = opts().tags.filter((entry) => key(entry) !== account);
          }), `Remove tag for ${account}`)))));
      list.hidden = !entries.size;
      if (active) user.focus();
    });
    tags.prepend(list, form);
  }
}
