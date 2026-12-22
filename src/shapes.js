// Formerna i presentationen: hur de ritas, och hur en bild klipps till en form.
// Allt räknas i slajdens egna mått, 1600 × 900, så att hörn, kanter och pilspetsar ser
// likadana ut på storbilden, i mobilen och i redigeraren.
export const SW = 1600, SH = 900

const poly = pts => (w, h) => `M${pts.map(([x, y]) => `${r(x * w)} ${r(y * h)}`).join('L')}Z`
const r = v => Math.round(v * 10) / 10
const roundRect = (w, h, q) => `M${r(q)} 0H${r(w - q)}A${r(q)} ${r(q)} 0 0 1 ${r(w)} ${r(q)}V${r(h - q)}A${r(q)} ${r(q)} 0 0 1 ${r(w - q)} ${r(h)}H${r(q)}A${r(q)} ${r(q)} 0 0 1 0 ${r(h - q)}V${r(q)}A${r(q)} ${r(q)} 0 0 1 ${r(q)} 0Z`

// En femuddig stjärna, utdragen så att den fyller hela rutan
const STAR = (() => {
  const p = Array.from({ length: 10 }, (_, i) => { const a = (i * 36 - 90) * Math.PI / 180, q = i % 2 ? 0.42 : 1; return [Math.cos(a) * q, Math.sin(a) * q] })
  const xs = p.map(v => v[0]), ys = p.map(v => v[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  return p.map(([x, y]) => [(x - x0) / (x1 - x0), (y - y0) / (y1 - y0)])
})()

// namn, hur formen ritas, storlek när den läggs in (procent av slajden) och var texten får plats
// (avstånd från rutans kanter i procent: uppe, höger, nere, vänster).
// sq: formen ska vara lika bred som hög från början, t.ex. en cirkel.
export const SHAPES = {
  rect: { name: 'Rektangel', d: (w, h) => `M0 0H${r(w)}V${r(h)}H0Z`, size: [36, 36], text: [3, 3, 3, 3] },
  round: { name: 'Rundad rektangel', d: (w, h) => roundRect(w, h, Math.min(w, h) * 0.18), size: [36, 36], text: [4, 4, 4, 4] },
  circle: { name: 'Cirkel', d: (w, h) => `M0 ${r(h / 2)}A${r(w / 2)} ${r(h / 2)} 0 1 1 ${r(w)} ${r(h / 2)}A${r(w / 2)} ${r(h / 2)} 0 1 1 0 ${r(h / 2)}Z`, size: [22.5, 40], sq: true, text: [15, 13, 15, 13] },
  tri: { name: 'Triangel', d: poly([[0.5, 0], [1, 1], [0, 1]]), size: [24, 38], text: [45, 22, 4, 22] },
  diamond: { name: 'Romb', d: poly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]), size: [22.5, 40], sq: true, text: [25, 22, 25, 22] },
  star: { name: 'Stjärna', d: poly(STAR), size: [23.6, 40], sq: true, text: [36, 26, 26, 26] },
  heart: {
    name: 'Hjärta', size: [22.5, 40], sq: true, text: [20, 16, 32, 16],
    d: (w, h) => { const p = (x, y) => `${r(x * w)} ${r(y * h)}`; return `M${p(0.5, 1)}C${p(0.4, 0.88)} ${p(0, 0.62)} ${p(0, 0.3)}C${p(0, 0.12)} ${p(0.12, 0)} ${p(0.27, 0)}C${p(0.37, 0)} ${p(0.46, 0.06)} ${p(0.5, 0.16)}C${p(0.54, 0.06)} ${p(0.63, 0)} ${p(0.73, 0)}C${p(0.88, 0)} ${p(1, 0.12)} ${p(1, 0.3)}C${p(1, 0.62)} ${p(0.6, 0.88)} ${p(0.5, 1)}Z` }
  },
  bolt: { name: 'Blixt', d: poly([[0.62, 0], [0.08, 0.56], [0.44, 0.56], [0.3, 1], [0.92, 0.38], [0.55, 0.38], [0.78, 0]]), size: [18, 44], text: [36, 24, 36, 24] },
  bubble: {
    name: 'Pratbubbla', size: [34, 36], text: [5, 5, 25, 5],
    d: (w, h) => { const b = h * 0.8, q = Math.min(w, b) * 0.2; return `M${r(q)} 0H${r(w - q)}A${r(q)} ${r(q)} 0 0 1 ${r(w)} ${r(q)}V${r(b - q)}A${r(q)} ${r(q)} 0 0 1 ${r(w - q)} ${r(b)}H${r(Math.max(w * 0.42, q))}L${r(w * 0.16)} ${r(h)}L${r(Math.max(w * 0.22, q))} ${r(b)}H${r(q)}A${r(q)} ${r(q)} 0 0 1 0 ${r(b - q)}V${r(q)}A${r(q)} ${r(q)} 0 0 1 ${r(q)} 0Z` }
  },
  wave: {
    name: 'Våg', size: [100, 30], at: [0, 70], text: [36, 3, 4, 3],
    d: (w, h) => { const a = h * 0.3, m = a / 2, p = (x, y) => `${r(x * w)} ${r(y)}`; return `M0 ${r(m)}C${p(0.085, -m / 3)} ${p(0.165, -m / 3)} ${p(0.25, m)}S${p(0.415, m * 7 / 3)} ${p(0.5, m)}S${p(0.665, -m / 3)} ${p(0.75, m)}S${p(0.915, m * 7 / 3)} ${p(1, m)}V${r(h)}H0Z` }
  },
  arrow: { name: 'Pil', size: [30, 28], text: [28, 16, 28, 4], d: (w, h) => { const t = Math.max(w - h * 0.6, w * 0.35); return `M0 ${r(h * 0.26)}H${r(t)}V0L${r(w)} ${r(h / 2)}L${r(t)} ${r(h)}V${r(h * 0.74)}H0Z` } },
  line: { name: 'Linje', size: [40, 4] }
}
export const isShape = k => Object.hasOwn(SHAPES, k)
// Formerna som en bild kan klippas till
export const MASKS = Object.keys(SHAPES).filter(k => k !== 'line')

// Formen som en svg-bana i en ruta på w × h (slajdmått), krympt så att kanten (bw) får plats innanför
const inset = (kind, w, h, bw) => ({ d: SHAPES[kind].d(Math.max(1, w - bw), Math.max(1, h - bw)), t: bw ? ` transform="translate(${r(bw / 2)} ${r(bw / 2)})"` : '' })

// Själva ritningen. fill och stroke är redan kontrollerade färger, eller tomma.
export function shapeSVG(kind, w, h, { fill = '', stroke = '', bw = 0, tip = false } = {}) {
  const open = `<svg viewBox="0 0 ${r(w)} ${r(h)}" preserveAspectRatio="none" aria-hidden="true">`
  if (kind === 'line') {
    const y = r(h / 2), t = tip ? Math.max(bw * 3.2, 18) : 0
    // Den breda osynliga linjen gör det lätt att träffa en tunn linje med musen
    return `${open}<path d="M0 ${y}H${r(w)}" fill="none" stroke="transparent" stroke-width="${Math.max(36, r(bw))}"/><path d="M0 ${y}H${r(w - t * 0.8)}" fill="none" stroke="${stroke}" stroke-width="${r(bw)}"/>${tip ? `<path d="M${r(w - t)} ${r(h / 2 - t * 0.55)}L${r(w)} ${y}L${r(w - t)} ${r(h / 2 + t * 0.55)}Z" fill="${stroke}"/>` : ''}</svg>`
  }
  const { d, t } = inset(kind, w, h, bw)
  return `${open}<path d="${d}"${t} fill="${fill || 'none'}"${bw ? ` stroke="${stroke}" stroke-width="${r(bw)}" stroke-linejoin="${kind === 'rect' ? 'miter' : 'round'}"` : ''}/></svg>`
}

// CSS som klipper en ruta till en form (bilder och toningar)
export function maskCSS(kind, w, h, bw = 0) {
  if (!isShape(kind) || kind === 'line' || (kind === 'rect' && !bw)) return ''
  const { d, t } = inset(kind, w, h, bw)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r(w)} ${r(h)}" preserveAspectRatio="none"><path d="${d}"${t}/></svg>`
  const u = `url(&quot;data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}&quot;) 0 0/100% 100% no-repeat`
  return `-webkit-mask:${u};mask:${u};`
}

// Små bilder av formerna till menyerna
const FLAT = ['rect', 'round', 'bubble', 'arrow']
export const shapeIcon = kind => {
  if (kind === 'line') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20L20 4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'
  const flat = FLAT.includes(kind), d = kind === 'wave' ? 'M0 9C4 2 8 2 12 9S20 16 24 9V21H0Z' : SHAPES[kind].d(24, flat ? 18 : 24)
  return `<svg viewBox="-2 -2 28 28" aria-hidden="true"><path d="${d}"${flat ? ' transform="translate(0 3)"' : ''} fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`
}

export const shapeItem = kind => {
  const { size: [w, h], at } = SHAPES[kind]
  const it = { type: 'shape', shape: kind, x: at ? at[0] : (100 - w) / 2, y: at ? at[1] : (100 - h) / 2, w, h }
  return kind === 'line' ? { ...it, border: '#ffffff', borderW: 5 }
    : { ...it, fill: '#ffcf33', border: '#ffffff', borderW: 0, text: '', size: 4, color: '#1a0d10', align: 'center', bold: true }
}
