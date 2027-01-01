const RTL = /^(ar|fa|ur)(-|$)/i;

export function uiLocale() {
  return globalThis.chrome?.i18n?.getUILanguage?.() || 'en';
}

export function isRtl(locale = uiLocale()) {
  return RTL.test(locale);
}

/** Looks up a Chrome extension message with an English fallback for tests. */
export function t(key, fallback, subs) {
  const list = subs == null ? undefined : (Array.isArray(subs) ? subs : [subs]).map(String);
  const msg = globalThis.chrome?.i18n?.getMessage?.(key, list);
  if (msg) return msg;
  if (!list) return fallback;
  return fallback.replace(/\$(\d+)/g, (_, i) => list[Number(i) - 1] ?? '');
}
