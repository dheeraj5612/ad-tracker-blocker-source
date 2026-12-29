// Original logo family for 22 browser utilities.
// Art is drawn on a 96x96 stage. At size > 48 it sits in the central 96x96 of the
// 128 viewBox (Web Store margins). At size <= 48 it fills the viewBox, so 6 stage
// units = 1px at 16 and block edges land on whole pixels.

const W = '#FFFDF8';

const bar = (x, y, w, h, fill = W, r = Math.min(w, h) / 2) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const dot = (x, y, r, fill = W) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const fill = (d, f, extra = '') => `<path d="${d}" fill="${f}"${extra}/>`;
const line = (d, w, c = W) =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
// Filled polygon with corners rounded by its own stroke.
const soft = (d, w, f) =>
  `<path d="${d}" fill="${f}" stroke="${f}" stroke-width="${w}" stroke-linejoin="round"/>`;

// Each entry: a = main gradient, b = optional second gradient,
// draw({A, B, cut, small}) -> markup. cut(maskMarkup, art) removes black areas from art.
const logos = {
  adblock: {
    a: ['#FF6464', '#B80F35'],
    draw: ({ A }) =>
      soft('M48 7L83 19V46C83 66 69 81 48 89C27 81 13 66 13 46V19Z', 14, A) +
      soft('M27 36H39L57 27V57L39 48H27Z', 6, W) + bar(66, 18, 9, 48, '#FFD166', 4) + soft('M33 51H41L45 66H37Z', 6, W),
  },
};

export const ids = Object.keys(logos);

export function svg(id, size = 128) {
  if (!Object.hasOwn(logos, id)) throw new Error(`Unknown logo id: ${id}`);
  if (!Number.isFinite(size) || size <= 0) throw new RangeError(`Invalid size: ${size}`);
  const { a, b, draw } = logos[id];
  const small = size <= 24;
  const key = `logo-${id}-${size}`.replace('.', '_');
  let defs = '';
  const gradient = (name, [from, to]) => {
    defs += `<linearGradient id="${key}-${name}" gradientUnits="userSpaceOnUse" x1="12" y1="0" x2="84" y2="96"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
    return `url(#${key}-${name})`;
  };
  const A = gradient('a', a);
  const B = b && gradient('b', b);
  const cut = (holes, art) => {
    defs += `<mask id="${key}-m" maskUnits="userSpaceOnUse" x="0" y="0" width="96" height="96"><path d="M0 0H96V96H0Z" fill="#fff"/>${holes}</mask>`;
    return `<g mask="url(#${key}-m)">${art}</g>`;
  };
  const art = draw({ A, B, cut, small });
  const place = size <= 48 ? 'scale(1.33333)' : 'translate(16 16)';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128"><defs>${defs}</defs><g transform="${place}">${art}</g></svg>`;
}
