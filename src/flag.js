// Lagens flaggor: två färger, ett mönster och en symbol. Ritas som SVG, så de blir skarpa i alla storlekar.
//
// En flagga sparas som { c1, c2, p, m, s, e, es, r }:
//   c1, c2  färgerna (#rrggbb, fritt val)
//   p       mönstret (se FLAG_PATTERNS)
//   m       'one' = ett stort motiv, 'tile' = upprepat som ett tapetmönster (bara mönster som kan upprepas)
//   s       mönstrets storlek, 0–100 (för ränder och rutor: hur många)
//   e       symbolen (en emoji ur FLAG_EMOJIS) och es dess storlek, 0–100
//   r       ring bakom symbolen: '' ingen, 'l' ljus, 'd' mörk
// Gamla flaggor saknar m, s, es och r. Då används standardvärdena, som ser ut precis som förut.
import { esc } from './ui.js'

// Snabbfärger överst. Alla andra färger går att välja med färghjulet.
export const FLAG_COLORS = ['#b0122e', '#ff5c7a', '#ff8c1a', '#ffcf33', '#2fbf71', '#0f7b5f', '#3aa0ff', '#1d3fa8', '#7b3fe4', '#111111', '#ffffff', '#8a5a2b']

// [id, namn, kan upprepas, standardstorlek, vad reglaget heter]
export const FLAG_PATTERNS = [
  ['plain', 'Enfärgad', false, 50, ''],
  ['hrand', 'Ränder', false, 10, 'Antal ränder'],
  ['vrand', 'Fält', false, 10, 'Antal fält'],
  ['kors', 'Kors', true, 40, 'Tjocklek'],
  ['diag', 'Diagonal', true, 50, 'Storlek'],
  ['kvad', 'Rutor', false, 0, 'Antal rutor'],
  ['cirkel', 'Cirkel', true, 50, 'Storlek'],
  ['stjarna', 'Stjärna', true, 50, 'Storlek'],
  ['kil', 'Kil', false, 33, 'Storlek'],
  ['hjarta', 'Hjärta', true, 50, 'Storlek'],
  ['sicksack', 'Sicksack', false, 30, 'Antal taggar']
]
export const patternInfo = id => FLAG_PATTERNS.find(x => x[0] === id) || FLAG_PATTERNS[0]

// Handplockade symboler i grupper, så att inget olämpligt hamnar på storbilden
export const FLAG_EMOJI_GROUPS = [
  ['Musik och film', ['🎸', '🎤', '🎧', '🎹', '🥁', '🎺', '🎷', '🎻', '🪩', '🎶', '💿', '📻', '🎬', '📺', '🍿', '🕹️']],
  ['Djur', ['🦄', '🐙', '🦊', '🐸', '🦁', '🐝', '🐧', '🐼', '🦖', '🦈', '🐢', '🦜', '🐱', '🐶', '🦉', '🐞']],
  ['Mat och dryck', ['🍕', '🌮', '🍔', '🍟', '🌭', '🍩', '🧁', '🍉', '🍓', '🥑', '🍺', '🍷', '🍸', '☕']],
  ['Pirat och äventyr', ['🏴‍☠️', '⚓', '🦜', '🗺️', '💰', '⚔️', '🧭', '🚀', '👽', '🤖', '🧙', '👻']],
  ['Symboler', ['⭐', '❤️', '🔥', '⚡', '💀', '👑', '🌈', '💎', '🍀', '🌙', '☀️', '🎯', '🏆', '🎉', '😎', '🤘']]
].map(([n, l]) => [n, [...new Set(l)]])
export const FLAG_EMOJIS = ['', ...new Set(FLAG_EMOJI_GROUPS.flatMap(g => g[1]))]

const okColor = c => /^#[0-9a-f]{6}$/i.test(c || '')
const clamp = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : d }

// Lag som inte har gjort någon flagga får en egen ändå, utifrån lagnamnet
export function defaultFlag(name = '') {
  let h = 0; for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0
  const n = FLAG_COLORS.length
  const c1 = FLAG_COLORS[h % n]; let c2 = FLAG_COLORS[(h >>> 4) % n]; if (c2 === c1) c2 = FLAG_COLORS[(h % n + 5) % n]
  // Bara de nio första mönstren, så att lag utan egen flagga behåller samma flagga som förut
  return { c1, c2, p: FLAG_PATTERNS[(h >>> 8) % 9][0], e: '' }
}
// Flaggan med alla värden ifyllda
export function flagOf(flag, name) {
  const f = flag && okColor(flag.c1) && okColor(flag.c2) ? flag : defaultFlag(name)
  const pi = patternInfo(f.p)
  return { c1: f.c1, c2: f.c2, p: pi[0], m: pi[2] && f.m === 'tile' ? 'tile' : 'one', s: clamp(f.s, pi[3]), e: f.e || '', es: clamp(f.es, 50), r: ['l', 'd'].includes(f.r) ? f.r : '' }
}
export const sameFlag = (a, b) => !!a && !!b && ['c1', 'c2', 'p', 'm', 's', 'e'].every(k => String(a[k] ?? '').toLowerCase() === String(b[k] ?? '').toLowerCase())

const n1 = v => +v.toFixed(2)
const STAR = (cx, cy, r) => Array.from({ length: 10 }, (_, i) => {
  const a = Math.PI / 5 * i - Math.PI / 2, rr = i % 2 ? r * 0.42 : r
  return `${n1(cx + rr * Math.cos(a))},${n1(cy + rr * Math.sin(a))}`
}).join(' ')
const HEART = (cx, cy, r) => {
  const k = r / 10, p = (x, y) => `${n1(cx + x * k)},${n1(cy + y * k)}`
  return `M${p(0, 9)} C${p(-14, -1)} ${p(-7, -13)} ${p(0, -5)} C${p(7, -13)} ${p(14, -1)} ${p(0, 9)}Z`
}
// Ett motiv i mitten av (cx, cy) med "radien" r
function motif(p, cx, cy, r, b) {
  if (p === 'cirkel') return `<circle cx="${n1(cx)}" cy="${n1(cy)}" r="${n1(r)}" fill="${b}"/>`
  if (p === 'stjarna') return `<polygon points="${STAR(cx, cy + r * 0.05, r)}" fill="${b}"/>`
  if (p === 'hjarta') return `<path d="${HEART(cx, cy, r)}" fill="${b}"/>`
  return ''
}

let uid = 0
// Själva mönstret, ovanpå färg 1
function shape(f) {
  const b = f.c2, k = f.s / 100
  switch (f.p) {
    case 'hrand': case 'vrand': {
      // 2–12 ränder. Standard (10) är tre lika breda, med färg 2 i mitten, precis som förut.
      const n = Math.round(2 + k * 10), hor = f.p === 'hrand', len = hor ? 60 : 90, w = len / n
      let o = ''
      for (let i = 1; i < n; i += 2) o += hor ? `<rect y="${n1(i * w)}" width="90" height="${n1(w)}" fill="${b}"/>` : `<rect x="${n1(i * w)}" width="${n1(w)}" height="60" fill="${b}"/>`
      return o
    }
    case 'kvad': {
      // Schackrutor: 2×2 som förut, upp till 12 i bredd
      const cols = Math.round(2 + k * 10), rows = Math.max(2, Math.round(cols * 2 / 3)), w = 90 / cols, h = 60 / rows
      let o = ''
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if ((x + y) % 2 === (cols === 2 ? 1 : 0)) o += `<rect x="${n1(x * w)}" y="${n1(y * h)}" width="${n1(w + 0.05)}" height="${n1(h + 0.05)}" fill="${b}"/>`
      return o
    }
    case 'kil': { const w = 20 + k * 60; return `<polygon points="0,0 ${n1(w)},30 0,60" fill="${b}"/>` }
    case 'sicksack': {
      // Ett sicksackband tvärs över flaggan
      const n = Math.round(3 + k * 12), w = 90 / n, a = 5 + 6 * (1 - k)
      let top = '', bot = ''
      for (let i = 0; i <= n * 2; i++) { const x = n1(i * w / 2), d = i % 2 ? a : -a; top += `${x},${n1(22 + d)} `; bot = `${x},${n1(38 + d)} ` + bot }
      return `<polygon points="${top}${bot}" fill="${b}"/>`
    }
  }
  if (f.m === 'tile') return tiled(f)
  switch (f.p) {
    case 'kors': { const t = 4 + k * 20; return `<rect x="${n1(30 - t / 2)}" width="${n1(t)}" height="60" fill="${b}"/><rect y="${n1(30 - t / 2)}" width="90" height="${n1(t)}" fill="${b}"/>` }
    case 'diag': {
      // Halva flaggan vid standardläget, som förut. Mindre: en hörntriangel. Större: mer av flaggan.
      const d = k < 0.5 ? 0.15 + 0.7 * k : k
      return d === 0.5 ? `<polygon points="0,60 90,0 90,60" fill="${b}"/>` : `<polygon points="${n1(90 - 180 * d)},60 90,${n1(60 - 120 * d)} 90,60" fill="${b}"/>`
    }
    case 'cirkel': return motif('cirkel', 45, 30, 6 + k * 24, b)
    case 'stjarna': return motif('stjarna', 45, 30, 8 + k * 28, b)
    case 'hjarta': return motif('hjarta', 45, 30, 8 + k * 26, b)
  }
  return ''
}
// Tapetmönster: rutan T upprepas över hela flaggan, med mitten av flaggan i mitten av en ruta
function tiled(f) {
  const b = f.c2, T = 7 + (f.s / 100) * 38, id = `fp${++uid}`, h = T / 2
  let inner = ''
  if (f.p === 'kors') { const t = T * 0.22; inner = `<rect x="${n1(h - t / 2)}" width="${n1(t)}" height="${n1(T)}" fill="${b}"/><rect y="${n1(h - t / 2)}" width="${n1(T)}" height="${n1(t)}" fill="${b}"/>` }
  else if (f.p === 'diag') inner = `<polygon points="0,${n1(T)} ${n1(T)},0 ${n1(T)},${n1(h)} ${n1(h)},${n1(T)}" fill="${b}"/><polygon points="0,0 ${n1(h)},0 0,${n1(h)}" fill="${b}"/>`
  else {
    // Förskjutna rader (som prickar på en klänning): en hel i mitten och fyra kvartar i hörnen
    const r = T * (f.p === 'cirkel' ? 0.2 : 0.27)
    inner = [[h, h], [0, 0], [T, 0], [0, T], [T, T]].map(([x, y]) => motif(f.p, x, y, r, b)).join('')
  }
  return `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" width="${n1(T)}" height="${n1(T)}" x="${n1(45 - h)}" y="${n1(30 - h)}">${inner}</pattern></defs><rect width="90" height="60" fill="url(#${id})"/>`
}

// En flagga i formatet 3:2. cls styr storleken via CSS, wave = vajar (storbilden)
export function flagSVG(flag, name, cls = '') {
  const f = flagOf(flag, name)
  let emoji = ''
  if (f.e) {
    const fs = 18 + f.es * 0.36   // 18–54 av flaggans 60 i höjd
    const ring = f.r ? `<circle cx="45" cy="30" r="${n1(fs * 0.68)}" fill="${f.r === 'l' ? '#ffffff' : '#111111'}" fill-opacity=".85"/>` : ''
    emoji = `${ring}<text x="45" y="${n1(30 + fs * 0.04)}" font-size="${n1(fs)}" text-anchor="middle" dominant-baseline="central">${esc(f.e)}</text>`
  }
  return `<svg class="flag ${cls}" viewBox="0 0 90 60" role="img" aria-label="Flagga för ${esc(name || 'laget')}"><rect width="90" height="60" fill="${f.c1}"/>${shape(f)}${emoji}<rect width="90" height="60" fill="none" stroke="#0003" stroke-width="2"/></svg>`
}
