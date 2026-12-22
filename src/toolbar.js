// Byggstenar till redigeraren: färgrutan med hexkod och toning, kanten och rutnätet med former.
import { esc } from './ui.js'
import { ic } from './icons.js'
import { SHAPES, shapeIcon } from './shapes.js'
import { paint } from './slides.js'

// "ff0044", "#FF0044" och (med short) "#f04" blir #ff0044. Annat blir null.
export function hexOf(text, short = true) {
  const m = String(text || '').trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i); if (!m) return null
  if (m[1].length === 3 && !short) return null
  return '#' + (m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]).toLowerCase()
}
// Förslag på andra färgen i en toning: en mörkare variant, eller något varmt om färgen är nästan svart eller vit
export function twin(c) {
  const n = [1, 3, 5].map(i => parseInt((hexOf(c) || '#6e0a1d').slice(i, i + 2), 16))
  const sum = n[0] + n[1] + n[2]
  return sum < 150 ? '#d13a7c' : sum > 690 ? '#ffcf33' : '#' + n.map(v => Math.round(v * 0.45).toString(16).padStart(2, '0')).join('')
}

// Färgerna som redan används i quizet: de du nyss valde först, sedan slajden du är på, sedan resten
export function deckColors(deck, cur, recent) {
  const out = new Set(recent), add = c => { const h = hexOf(c); if (h) out.add(h) }
  const s0 = deck.slides[cur]
  for (const s of [s0, ...deck.slides.filter(s => s !== s0)]) {
    if (!s) continue
    add(s.bg); add(s.bg2)
    for (const it of s.items) { if (it.type !== 'image') { for (const r of [...it.runs || [], it]) { add(r.color); add(r.color2) } add(it.fill); add(it.fill2) } if (it.borderW) add(it.border) }
  }
  for (const c of ['#ffffff', '#000000', '#ffcf33', '#b0122e']) out.add(c)
  return [...out].slice(0, 16)
}

// Allt som kan ha en toning: fältet för första färgen, andra färgen och riktningen
export const GRAD = { bg: ['bg', 'bg2', 'bgA'], fill: ['fill', 'fill2', 'ga'], color: ['color', 'color2', 'ca'] }
export const paintOf = (o, key) => { const [a, b, d] = GRAD[key] || [key], v = hexOf(o[a]); return v ? paint(v, b && hexOf(o[b]), o[d]) : '' }
const PRESETS = [['#1f1147', '#d13a7c'], ['#b0122e', '#ff8a3d'], ['#ffcf33', '#ff5f6d'], ['#0b2a4a', '#1fb6c9'], ['#ffffff', '#ffcf33'], ['#17744b', '#b8e986']]
const DIRS = [[180, 'Uppifrån och ner'], [90, 'Från vänster till höger'], [0, 'Nerifrån och upp'], [270, 'Från höger till vänster'], [135, 'Snett ner åt höger'], [45, 'Snett upp åt höger'], [315, 'Snett upp åt vänster'], [225, 'Snett ner åt vänster']]

const row = (key, v, colors, name) => `<span class="dots">${colors.map(c => `<button class="dot" data-a="col" data-k="${key}" data-v="${c}" style="background:${c}" title="${c.toUpperCase()}" aria-label="Färgen ${c.toUpperCase()}" aria-pressed="${c === v}"></button>`).join('')}</span>
  <span class="crow"><input type="color" data-f="${key}" value="${esc(v)}" title="Egen färg" aria-label="${name}">
    <input class="hex" data-f="${key}" data-hex value="${esc(v.toUpperCase())}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${name}, hexkod" placeholder="#FFCF33"></span>`

// En färgknapp som fäller ut färgväljare, hexkod och quizets färger. Kan färgen bli en toning finns också riktning och färdiga toningar.
//   of: det som har färgen (slajden, saken eller textens format).  stop: vilken av toningens två färger som ändras
//   none: texten på knappen som tar bort färgen.  face: hur knappen ser ut (annars en färgruta och namnet)
export function colorPop({ key, label, of, fallback = '#ffffff', open, stop = 0, none = '', face = '', colors }) {
  const [k1, k2, kd] = GRAD[key] || [key], v = hexOf(of[k1]), c1 = v || fallback, c2 = v && k2 ? hexOf(of[k2]) : null
  const dir = String(of[kd] ?? 180), rad = dir === 'r', mode = !c2 ? '0' : rad ? 'r' : 'l', p = v ? paint(c1, c2, dir) : ''
  const btn = `<button class="${face ? 'ic' : 'rowbtn'}" data-a="pop" data-v="c-${key}" aria-expanded="${open}"${face ? ` title="${label}" aria-label="${label}"` : ''}>${face
    ? `<span class="ca">${face}<i data-sg="${key}" style="background:${p}"></i></span>` : `<i class="sw${v ? '' : ' none'}" data-sg="${key}" style="background:${p}"></i>${label}`}</button>`
  if (!open) return `<span class="popwrap">${btn}</span>`
  const second = !!(c2 && stop)
  return `<span class="popwrap">${btn}<span class="popmenu cpop" data-key="${key}">
    ${k2 ? `<span class="seg" role="group" aria-label="Färg eller toning">${[['0', 'En färg'], ['l', 'Toning'], ['r', 'Rund']].map(([m, t]) => `<button class="${mode === m ? 'on' : ''}" data-a="gk" data-v="${m}" aria-pressed="${mode === m}">${t}</button>`).join('')}</span>` : ''}
    ${c2 ? `<span class="stops">${[c1, c2].map((c, i) => `<button class="stp" data-a="stop" data-v="${i}" aria-pressed="${second === !!i}" title="${i ? 'Andra' : 'Första'} färgen" aria-label="${i ? 'Andra' : 'Första'} färgen"><i data-sw="${i ? k2 : k1}" style="background:${c}"></i></button>`)
      .join(`<span class="gbar" style="background:linear-gradient(90deg,${c1},${c2})"></span>`)}<button class="ic" data-a="gsw" title="Byt plats på färgerna" aria-label="Byt plats på färgerna">${ic('swap')}</button></span>` : ''}
    ${row(second ? k2 : k1, second ? c2 : c1, colors, label)}
    ${c2 && !rad ? `<span class="dirs" role="group" aria-label="Toningens riktning">${DIRS.map(([d, t]) => `<button data-a="gdir" data-k="${kd}" data-v="${d}" aria-pressed="${dir === String(d)}" title="${t}" aria-label="${t}">${ic('up', `rotate:${d}deg`)}</button>`).join('')}</span>
      <label class="rg">Vinkel <input type="range" min="0" max="359" data-f="${kd}" value="${esc(dir)}" aria-label="Toningens vinkel"><output data-ang>${esc(dir)}°</output></label>` : ''}
    ${k2 ? `<span class="gps" role="group" aria-label="Färdiga toningar">${PRESETS.map(([a, b]) => `<button data-a="gpre" data-v="${a}|${b}" style="background:linear-gradient(135deg,${a},${b})" title="Färdig toning" aria-label="Färdig toning från ${a} till ${b}"></button>`).join('')}</span>` : ''}
    ${none ? `<button class="linkb" data-a="colnone" data-k="${key}">${none}</button>` : ''}</span></span>`
}

// Kantens tjocklek som streck man väljer mellan
const WIDTHS = [[0, 'Ingen kant'], [2, 'Tunn'], [5, 'Mellan'], [10, 'Tjock'], [20, 'Extra tjock']]
export const widthRow = (cur, line = false) => `<span class="wids" role="group" aria-label="Tjocklek">${WIDTHS.filter(([v]) => v || !line).map(([v, l]) => `<button data-a="bw" data-v="${v}" title="${l}" aria-label="${l}" aria-pressed="${Number(cur || 0) === v}">${v ? `<i style="height:${{ 2: 2, 5: 4, 10: 7, 20: 12 }[v]}px"></i>` : ic('x')}</button>`).join('')}</span>`

// Rutnätet med former. act är vad ett klick gör: lägga till, byta form eller klippa en bild.
export const shapeGrid = (act, kinds, cur) => `<span class="popmenu shpop">${kinds.map(k => `<button class="ic" data-a="${act}" data-v="${k}" title="${SHAPES[k].name}" aria-label="${SHAPES[k].name}"${cur ? ` aria-pressed="${cur === k}"` : ''}>${shapeIcon(k)}</button>`).join('')}</span>`
