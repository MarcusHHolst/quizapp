// Lagens flaggor: två färger, ett mönster och en symbol. Ritas som SVG, så de blir skarpa i alla storlekar.
import { esc } from './ui.js'

export const FLAG_COLORS = ['#b0122e', '#ff5c7a', '#ff8c1a', '#ffcf33', '#2fbf71', '#0f7b5f', '#3aa0ff', '#1d3fa8', '#7b3fe4', '#111111', '#ffffff', '#8a5a2b']
// [id, namn]
export const FLAG_PATTERNS = [['plain', 'Enfärgad'], ['hrand', 'Ränder'], ['vrand', 'Tre fält'], ['kors', 'Kors'], ['diag', 'Diagonal'], ['kvad', 'Rutor'], ['cirkel', 'Cirkel'], ['stjarna', 'Stjärna'], ['kil', 'Kil']]
export const FLAG_EMOJIS = ['', '🎸', '🎤', '🎧', '🎹', '🥁', '🎺', '🎬', '📺', '🕹️', '🦄', '🐙', '🦊', '🐸', '🦁', '🐝', '🍕', '🌮', '🍺', '☕', '🔥', '⚡', '💀', '👑', '🚀', '🌈', '💎', '🏴‍☠️', '⭐', '❤️']

const okColor = c => /^#[0-9a-f]{6}$/i.test(c || '')
// Lag som inte har gjort någon flagga får en egen ändå, utifrån lagnamnet
export function defaultFlag(name = '') {
  let h = 0; for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0
  const n = FLAG_COLORS.length
  const c1 = FLAG_COLORS[h % n]; let c2 = FLAG_COLORS[(h >>> 4) % n]; if (c2 === c1) c2 = FLAG_COLORS[(h % n + 5) % n]
  return { c1, c2, p: FLAG_PATTERNS[(h >>> 8) % FLAG_PATTERNS.length][0], e: '' }
}
export const flagOf = (flag, name) => (flag && okColor(flag.c1) && okColor(flag.c2) ? flag : defaultFlag(name))
export const sameFlag = (a, b) => !!a && !!b && a.c1 === b.c1 && a.c2 === b.c2 && a.p === b.p && (a.e || '') === (b.e || '')

const STAR = (cx, cy, r) => Array.from({ length: 10 }, (_, i) => {
  const a = Math.PI / 5 * i - Math.PI / 2, rr = i % 2 ? r * 0.42 : r
  return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`
}).join(' ')

// En flagga i formatet 3:2. cls styr storleken via CSS, wave = vajar (storbilden)
export function flagSVG(flag, name, cls = '') {
  const f = flagOf(flag, name), a = f.c1, b = f.c2
  const shape = {
    plain: '',
    hrand: `<rect y="20" width="90" height="20" fill="${b}"/>`,
    vrand: `<rect x="30" width="30" height="60" fill="${b}"/>`,
    kors: `<rect x="24" width="12" height="60" fill="${b}"/><rect y="24" width="90" height="12" fill="${b}"/>`,
    diag: `<polygon points="0,60 90,0 90,60" fill="${b}"/>`,
    kvad: `<rect x="45" width="45" height="30" fill="${b}"/><rect y="30" width="45" height="30" fill="${b}"/>`,
    cirkel: `<circle cx="45" cy="30" r="18" fill="${b}"/>`,
    stjarna: `<polygon points="${STAR(45, 31, 22)}" fill="${b}"/>`,
    kil: `<polygon points="0,0 40,30 0,60" fill="${b}"/>`
  }[f.p] ?? ''
  const emoji = f.e ? `<text x="45" y="31" font-size="26" text-anchor="middle" dominant-baseline="central">${esc(f.e)}</text>` : ''
  return `<svg class="flag ${cls}" viewBox="0 0 90 60" role="img" aria-label="Flagga för ${esc(name || 'laget')}"><rect width="90" height="60" fill="${a}"/>${shape}${emoji}<rect width="90" height="60" fill="none" stroke="#0003" stroke-width="2"/></svg>`
}
