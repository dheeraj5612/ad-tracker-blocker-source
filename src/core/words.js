// "Bold word starts". Only scripts written with spaces between words: splitting Arabic breaks letter
// joining, and an unspaced CJK run would be treated as one very long word.
const WORD = /[\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}][\p{sc=Latin}\p{sc=Greek}\p{sc=Cyrillic}\p{M}'’]*/gu;

/** Split text into [bold, string] pieces; `strength` is the percentage of each word to bold. */
export function segments(text, strength = 40) {
  const out = [];
  let last = 0;
  for (const { 0: word, index } of text.matchAll(WORD)) {
    let n = Math.max(1, Math.min(word.length, Math.round((word.length * strength) / 100)));
    while (/\p{M}/u.test(word[n] ?? '')) n++; // never separate a letter from its accent
    if (index > last) out.push([false, text.slice(last, index)]);
    out.push([true, word.slice(0, n)]);
    last = index + n;
  }
  if (last < text.length) out.push([false, text.slice(last)]);
  return out;
}
