// Byggstenar till verktygsraden i redigeraren: färgrutan med hexkod och toning, och rutnätet med former.
import { esc } from './ui.js'
import { SHAPES, shapeIcon } from './shapes.js'

// "ff0044", "#FF0044" och (med short) "#f04" blir #ff0044. Annat blir null.
export function hexOf(text, short = true) {
  const m = String(text || '').trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i); if (!m) return null
  if (m[1].length === 3 && !short) return null
  return '#' + (m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1]).toLowerCase()
}
// En mörkare variant, som förslag på andra färgen i en toning
export const darker = c => '#' + [1, 3, 5].map(i => Math.round(parseInt((hexOf(c) || '#6e0a1d').slice(i, i + 2), 16) * 0.45).toString(16).padStart(2, '0')).join('')

// Färgerna som redan används i quizet: de du nyss valde först, sedan slajden du är på, sedan resten
export function deckColors(deck, cur, recent) {
  const out = new Set(recent), add = c => { const h = hexOf(c); if (h) out.add(h) }
  const s0 = deck.slides[cur]
  for (const s of [s0, ...deck.slides.filter(s => s !== s0)]) {
    if (!s) continue
    add(s.bg); add(s.bg2)
    for (const it of s.items) { if (it.type !== 'image') { for (const r of it.runs || []) add(r.color); add(it.color); add(it.fill); add(it.fill2) } if (it.borderW) add(it.border) }
  }
  for (const c of ['#ffffff', '#000000', '#ffcf33', '#b0122e']) out.add(c)
  return [...out].slice(0, 16)
}

const row = (key, v, colors, name) => `<span class="crow"><input type="color" data-f="${key}" value="${esc(v)}" aria-label="${name}">
    <input class="hex" data-f="${key}" data-hex value="${esc(v.toUpperCase())}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${name}, hexkod" placeholder="#FFCF33"></span>
  <span class="dots">${colors.map(c => `<button class="dot" data-a="col" data-k="${key}" data-v="${c}" style="background:${c}" title="${c.toUpperCase()}" aria-label="Färgen ${c.toUpperCase()}"></button>`).join('')}</span>`

// En färgknapp som fäller ut färgväljare, hexkod och quizets färger.
//   none: det går att välja ingen färg.  grad: { key, value, dirKey, dir } om färgen kan bli en toning.  extra: mer innehåll i rutan
export function colorPop({ key, label, value, fallback = '#ffffff', open, none = false, grad = null, extra = '', colors }) {
  const v = hexOf(value), g = v && hexOf(grad?.value)
  return `<span class="popwrap"><button class="ico colbtn" data-a="pop" data-v="c-${key}" aria-expanded="${open}"><i class="sw${v ? '' : ' none'}" data-sw="${key}"${v ? ` style="background:${g ? `linear-gradient(90deg,${v},${g})` : v}"` : ''}></i>${label}<span class="caret">▾</span></button>
    ${open ? `<span class="popmenu cpop">${row(key, v || fallback, colors, label)}
      ${none ? `<button class="sec small" data-a="colnone" data-k="${key}">Ingen ${label.toLowerCase()}</button>` : ''}
      ${extra}
      ${grad ? `<label class="chk"><input type="checkbox" data-grad="${key}" ${g ? 'checked' : ''}> Toning till en andra färg</label>
        ${g ? `${row(grad.key, g, colors, 'Andra färgen')}<span class="seg gdir" role="group" aria-label="Toningens riktning">${[['180', '↓', 'Uppifrån och ner'], ['90', '→', 'Från vänster till höger'], ['135', '↘', 'Snett'], ['r', '◎', 'Rund, inifrån och ut']]
          .map(([d, l, t]) => `<button class="${String(grad.dir ?? 180) === d ? 'on' : ''}" data-a="gdir" data-k="${grad.dirKey}" data-v="${d}" title="${t}" aria-label="${t}">${l}</button>`).join('')}</span>` : ''}` : ''}</span>` : ''}</span>`
}

export const WIDTHS = [[0, 'Ingen'], [2, 'Tunn'], [5, 'Mellan'], [10, 'Tjock'], [20, 'Extra tjock']]
export const widthRow = (cur, line = false) => `<label class="pcol">Tjocklek <select data-f="borderW">${WIDTHS.filter(([v]) => v || !line).map(([v, l]) => `<option value="${v}" ${Number(cur || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`

// Rutnätet med former. act är vad ett klick gör: lägga till, byta form eller klippa en bild.
export const shapeGrid = (act, kinds, cur) => `<span class="popmenu shpop">${kinds.map(k => `<button class="ico${cur === k ? ' armed' : ''}" data-a="${act}" data-v="${k}" title="${SHAPES[k].name}" aria-label="${SHAPES[k].name}">${shapeIcon(k)}</button>`).join('')}</span>`
