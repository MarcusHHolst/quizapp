// Presentationens bilder: hur en bild ritas (samma på storbilden, i mobilen och i
// redigeraren) och hur bilder krymps och laddas upp till Supabase Storage.
//
// En slajd ser ut så här:
//   { id, kind: 'slide' | 'question' | 'round', bg: '#6e0a1d', bgImage: 'https://…' | null,
//     q: { kind: 'text' | 'mc', label, fields, facit, options },   (bara frågeslajdar, med facit)
//     title: 'Runda 2',                                              (bara rundstart)
//     ref: { r: 2, q: 3, n: 9, g: 1 },   (räknas ut: runda och fråga i databasen, frågans löpande nummer
//                                         genom hela quizet, och vilken rundstart i ordningen den hör till)
//     solo: true,   (frågan ligger efter en rundstart men hör inte till den: rundan har slutat)
//     items: [ { type: 'text',  x, y, w, h, text, size, color, align, bold },
//              { type: 'image', x, y, w, h, src, fit: 'contain' | 'cover', crop: { x, y, z }, mask: 'circle' },
//              { type: 'shape', x, y, w, h, shape: 'star', fill, border, borderW, text … } ] }
// Toningar: bg2 och bgA på slajden, fill2 och ga på en saks fyllning, color2 och ca på texten (andra färgen, och riktningen i grader eller 'r' för rund).
// Texter kan ha runs: delar av texten med eget utseende (se src/richtext.js).
// Allt på en slajd kan också ha rot (grader), op (synlighet i procent), shadow, lock (låst i redigeraren) och group.
// x, y, w och h är procent av bildens bredd och höjd. size är procent av bredden,
// så texten blir lika stor i förhållande till bilden på en mobil som på projektorn.
import { sb } from './supabase.js'
import { stripNo, isSolo, soloTitle } from './numbers.js'
import { esc } from './ui.js'
import { FMT, hasRuns, retext } from './richtext.js'
import { SW, SH, SHAPES, isShape, shapeSVG, maskCSS } from './shapes.js'

export const DEFAULT_BG = '#6e0a1d'

// Övergångar när en slajd visas. Ingen övergång är standard.
export const TRANSITIONS = [['none', 'Ingen'], ['fade', 'Tona in'], ['right', 'In från höger'], ['left', 'In från vänster'], ['up', 'In underifrån'], ['zoom', 'Zooma in']]

// Visa en ny slajd i en ruta, med slajdens övergång. Den gamla ligger kvar under tills den nya är framme.
// simple: bara tona (mobiler, så äldre telefoner inte hackar)
export function showSlideIn(wrap, slide, { animate = true, simple = false } = {}) {
  const t = TRANSITIONS.some(([k]) => k === slide?.transition) ? slide.transition : 'none'
  const old = wrap.querySelector('.stage:not(.leaving)')
  wrap.insertAdjacentHTML('beforeend', slideHTML(slide))
  const neu = wrap.lastElementChild
  if (!old) return
  if (!animate || t === 'none' || matchMedia('(prefers-reduced-motion: reduce)').matches) { wrap.querySelectorAll('.stage').forEach(s => { if (s !== neu) s.remove() }); return }
  old.classList.add('leaving')
  neu.classList.add('entering', `tr-${simple ? 'fade' : t}`)
  setTimeout(() => { wrap.querySelectorAll('.stage.leaving').forEach(s => s.remove()); neu.classList.remove('entering', `tr-${simple ? 'fade' : t}`) }, 700)
}
const num = (v, d = 0) => Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : d
const color = (c, d) => /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : d
const url = u => /^https:\/\/[^\s"'()<>\\]+$/.test(u || '') ? u : ''
export const uid = () => crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)

// En färg, eller en toning mellan två färger
export const paint = (c1, c2, a) => !color(c2, '') ? c1 : a === 'r' ? `radial-gradient(circle,${c1},${c2})` : `linear-gradient(${num(a, 180)}deg,${c1},${c2})`

// Rotation, genomskinlighet och skugga. Skuggan faller alltid nedåt, även när saken är roterad.
function fxCSS(it, fade = true) {
  const rot = num(it.rot), op = Math.min(100, Math.max(0, num(it.op ?? 100, 100))), a = rot * Math.PI / 180
  return (rot ? `transform:rotate(${rot}deg);` : '') + (fade && op < 100 ? `opacity:${op / 100};` : '')
    + (it.shadow ? `filter:drop-shadow(${num(Math.sin(a) * 0.5)}cqw ${num(Math.cos(a) * 0.5)}cqw .6cqw rgb(0 0 0/.5));` : '')
}
// Text med toning: färgen ligger som bakgrund och klipps till bokstäverna. --tc är för det som inte klipps, som punkterna i en lista.
const inkCSS = f => `background:${paint(color(f.color, '#ffffff'), f.color2, f.ca)};-webkit-background-clip:text;background-clip:text;color:transparent;--tc:${color(f.color, '#ffffff')};`
const hasInk = f => !!color(f.color2, '')
// Emojier behåller sina egna färger när texten runt om har en toning
export const EMOJI = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*/gu
const emo = (html, on) => on ? html.replace(EMOJI, m => `<span class="em">${m}</span>`) : html
// Texten i en ruta eller form. Med toning är den bara så bred som orden, så att hela toningen syns.
const txHTML = it => `<div class="tx"${hasInk(it) ? ` style="${inkCSS(it)}align-self:${{ left: 'flex-start', right: 'flex-end' }[it.align] || 'center'}"` : ''}>${textBody(it)}</div>`
const decoOf = f => [f.underline && 'underline', f.strike && 'line-through'].filter(Boolean).join(' ') || 'none'
function textCSS(it) {
  const align = ['left', 'center', 'right'].includes(it.align) ? it.align : 'center'
  const valign = { top: 'flex-start', bottom: 'flex-end' }[it.valign] || 'center'
  const font = FONTS.includes(it.font) ? it.font : 'Rubik'
  const deco = hasRuns(it) ? 'none' : decoOf(it)   // med runs får varje bit sitt eget streck
  return `color:${color(it.color, '#ffffff')};font-size:${num(it.size, 4)}cqw;text-align:${align};justify-content:${valign};`
    + `font-family:'${font}',system-ui,sans-serif;font-weight:${it.bold ? 800 : 500};font-style:${it.italic ? 'italic' : 'normal'};text-decoration:${deco};line-height:${num(it.lh, 1.15)}`
}
// En bit text med eget utseende. Allt som inte är eget ärvs från rutan.
function runCSS(it, r) {
  const e = { ...it, ...r }, d = decoOf(e), own = 'color' in r || 'color2' in r || 'ca' in r
  return (!own ? '' : hasInk(e) ? inkCSS(e) : `color:${color(e.color, '#ffffff')};`) + (r.size != null ? `font-size:${num(r.size, 4)}cqw;` : '') + (FONTS.includes(r.font) ? `font-family:'${r.font}',system-ui,sans-serif;` : '')
    + ('bold' in r ? `font-weight:${r.bold ? 800 : 500};` : '') + ('italic' in r ? `font-style:${r.italic ? 'italic' : 'normal'};` : '') + (d !== 'none' ? `text-decoration:${d};` : '')
}
// edit: medan man skriver får varje bit med sig sitt format (data-r), så att det går att läsa tillbaka
export function textBody(it, edit = false) {
  const text = it.text || '', tail = edit && !it.list && text.endsWith('\n') ? '<br>' : ''
  if (!hasRuns(it)) return (it.list && text ? `<ul>${text.split('\n').map(l => `<li>${emo(esc(l), hasInk(it))}</li>`).join('')}</ul>` : emo(esc(text), hasInk(it)).replace(/\n/g, '<br>')) + tail
  const span = (t, r) => {
    const css = runCSS(it, r), own = Object.fromEntries(FMT.filter(k => k in r).map(k => [k, r[k]]))
    const html = emo(esc(t), hasInk({ ...it, ...r }))
    return !t ? '' : css || Object.keys(own).length ? `<span style="${css}"${edit ? ` data-r="${esc(JSON.stringify(own))}"` : ''}>${html}</span>` : html
  }
  const lines = ['']
  for (const r of it.runs) r.t.split('\n').forEach((t, k) => { if (k) lines.push(''); lines[lines.length - 1] += span(t, r) })
  return (it.list ? `<ul>${lines.map(l => `<li>${l}</li>`).join('')}</ul>` : lines.join('<br>')) + tail
}

function shapeHTML(it, i, pos) {
  const kind = isShape(it.shape) ? it.shape : 'rect', w = num(it.w, 20) * SW / 100, h = num(it.h, 10) * SH / 100
  const bw = color(it.border, '') ? num(it.borderW) * 1.6 : 0, fill = color(it.fill, ''), grad = fill && color(it.fill2, '')
  const op = Math.min(100, Math.max(0, num(it.op ?? 100, 100)))
  const art = (grad && kind !== 'line' ? `<div class="fl" style="background:${paint(fill, it.fill2, it.ga)};${maskCSS(kind, w, h, bw)}"></div>` : '')
    + shapeSVG(kind, w, h, { fill: grad ? 'transparent' : fill, stroke: it.border, bw, tip: !!it.tip })
  const [t, r, b, l] = SHAPES[kind].text || []
  return `<div class="si st-shape" data-i="${i}" style="${pos}${fxCSS(it, false)}"><div class="sh"${op < 100 ? ` style="opacity:${op / 100}"` : ''}>${art}</div>`
    + (kind === 'line' ? '' : `<div class="stx" style="inset:${t}% ${r}% ${b}% ${l}%;${textCSS(it)}">${txHTML(it)}</div>`) + '</div>'
}

function itemHTML(it, i) {
  const pos = `left:${num(it.x)}%;top:${num(it.y)}%;width:${num(it.w, 20)}%;height:${num(it.h, 10)}%;`
  if (it.type === 'shape') return shapeHTML(it, i, pos)
  if (it.type === 'video') {
    // Överallt utom på storbilden visas videon som en stillbild med en liten play-symbol
    const poster = url(it.poster) || (it.embed?.p === 'youtube' && /^[\w-]{6,20}$/.test(it.embed.id) ? `https://i.ytimg.com/vi/${it.embed.id}/hqdefault.jpg` : '')
    const tag = it.embed ? { youtube: 'YouTube', vimeo: 'Vimeo' }[it.embed.p] || 'Video' : 'Video'
    return `<div class="si st-vid" data-i="${i}" style="${pos}${fxCSS(it)}">${poster ? `<img src="${esc(poster)}" style="object-fit:${it.fit === 'cover' ? 'cover' : 'contain'}" alt="" draggable="false">` : `<span class="vtag">${tag}</span>`}<span class="vplay" aria-hidden="true">▶</span></div>`
  }
  if (it.type === 'image') {
    const src = url(it.src), mask = isShape(it.mask) && it.mask !== 'line' ? it.mask : '', bw = color(it.border, '') ? num(it.borderW) * 1.6 : 0
    if (!mask && !it.crop && !bw) return `<div class="si st-img" data-i="${i}" style="${pos}${fxCSS(it)}">${src ? `<img src="${esc(src)}" style="object-fit:${it.fit === 'cover' ? 'cover' : 'contain'}" alt="" draggable="false">` : ''}</div>`
    // Beskuren eller klippt till en form: bilden täcker alltid rutan, zoomas runt den valda punkten och klipps
    const w = num(it.w, 20) * SW / 100, h = num(it.h, 10) * SH / 100, c = it.crop || {}
    const cx = Math.min(100, Math.max(0, num(c.x, 50))), cy = Math.min(100, Math.max(0, num(c.y, 50))), z = Math.min(40, Math.max(1, Number(c.z) || 1))
    return `<div class="si st-img" data-i="${i}" style="${pos}${fxCSS(it)}"><div class="cl" style="${maskCSS(mask || 'rect', w, h, bw)}">${src ? `<img src="${esc(src)}" style="object-fit:cover;object-position:${cx}% ${cy}%;transform:scale(${z});transform-origin:${cx}% ${cy}%" alt="" draggable="false">` : ''}</div>${bw ? shapeSVG(mask || 'rect', w, h, { stroke: it.border, bw }) : ''}</div>`
  }
  const bw = num(it.borderW, 0)
  const box = `${color(it.fill, '') ? `background:${paint(it.fill, it.fill2, it.ga)};` : ''}${bw && color(it.border, '') ? `border:${bw / 10}cqw solid ${it.border};` : ''}${color(it.fill, '') || bw ? 'padding:.6cqw 1cqw;border-radius:.6cqw;' : ''}`
  return `<div class="si st-text" data-i="${i}" style="${pos}${fxCSS(it)}${box}${textCSS(it)}">${txHTML(it)}</div>`
}

// Typsnitten som går att välja. De hämtas från Google Fonts första gången de används.
const FULL = 'ital,wght@0,400;0,700;1,400;1,700'
const AXES = { 'Londrina Solid': 'wght@400;900', Inter: FULL, Montserrat: FULL, Poppins: FULL, 'Playfair Display': FULL, Merriweather: FULL, 'Roboto Mono': FULL, Oswald: 'wght@400;700' }
export const FONTS = ['Rubik', 'Londrina Solid', 'Inter', 'Montserrat', 'Poppins', 'Oswald', 'Bebas Neue', 'Anton', 'Playfair Display', 'Merriweather', 'Lobster', 'Pacifico', 'Permanent Marker', 'Bangers', 'Righteous', 'Press Start 2P', 'Roboto Mono']
const loaded = new Set(['Rubik'])
export function loadFonts(deck) {
  const want = new Set((deck?.slides || [deck]).flatMap(s => (s?.items || []).flatMap(i => [i.font, ...(Array.isArray(i.runs) ? i.runs.map(r => r?.font) : [])])).filter(f => FONTS.includes(f) && !loaded.has(f)))
  want.forEach(f => {
    loaded.add(f)
    const l = document.createElement('link'); l.rel = 'stylesheet'
    l.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(f).replace(/%20/g, '+')}${AXES[f] ? ':' + AXES[f] : ''}&display=swap`
    document.head.append(l)
  })
}

export function slideHTML(s) {
  loadFonts(s)
  if (!s) return `<div class="stage" style="background-color:${DEFAULT_BG}"></div>`
  const img = url(s.bgImage)
  const base = color(s.bg, DEFAULT_BG), layers = [img && `url('${esc(img)}')`, color(s.bg2, '') && paint(base, s.bg2, s.bgA)].filter(Boolean)
  const bg = `background-color:${base};${layers.length ? `background-image:${layers.join(',')};` : ''}`
  return `<div class="stage" style="${bg}">${(s.items || []).map(itemHTML).join('')}</div>`
}

export const textItem = (text, o = {}) => ({ type: 'text', x: 10, y: 38, w: 80, h: 24, text, size: 5, color: '#ffffff', align: 'center', bold: true, ...o })
export const blankSlide = (kind = 'slide') => ({ id: uid(), kind, bg: DEFAULT_BG, bgImage: null, items: [] })
// Frågetyperna i redigeraren: [typ, ikon, namn, förklaring]
export const QTYPES = [
  ['text', '✏️', 'Fritext', 'Laget skriver svaret i ett eller flera fält'],
  ['mc', '☑️', 'Flerval', 'Laget röstar, majoriteten vinner'],
  ['tf', '⚖️', 'Sant/falskt', 'Två stora knappar, majoriteten vinner'],
  ['seg', '▦', 'Segment', 'Ett rutnät av rutor, t.ex. 8 låtar med artist och låt'],
  ['ord', '↕️', 'Ordning', 'Laget sorterar saker i rätt ordning'],
  ['sld', '🎚️', 'Reglage', 'Laget gissar ett tal, t.ex. ett årtal, på ett reglage'],
  ['pin', '📍', 'Fäst svar', 'Laget sätter en nål på en bild, t.ex. en karta'],
  ['brain', '💡', 'Kasta in', 'Laget kastar in hur många förslag som helst, t.ex. artisterna i kakafonin. En poäng per träff'],
  ['buzz', '⚡', 'Snabbhet', 'Snabbast vinner: kaptenen drar i spaken när ni släpper den. Ropa ut eller skriv först'],
  ['live', '🎤', 'Live', 'Karaoke och andra lekar på scenen: ni skriver frågan på plats och kan ge bonus till laget som var uppe']]
export const ORD_MAX = 10, BRAIN_MAX = 50
export const SEG_MAX_ROWS = 10, SEG_MAX_COLS = 4
// Sant/falskt är ett flerval med två fasta alternativ, så lagen och rättningen behandlar det som flerval
export const TF = ['Sant', 'Falskt']
export const isChoice = q => q?.kind === 'mc' || q?.kind === 'tf'
export const blankQ = (kind = 'text', label = '') => kind === 'mc'
  ? { kind: 'mc', label, fields: [], facit: '', options: ['', '', ''] }
  : kind === 'tf' ? { kind: 'tf', label, fields: [], facit: '', options: [...TF] }
  : kind === 'pin' ? { kind: 'pin', label, fields: [], options: [], facit: '', img: '', ar: 0.75, x: null, y: null, green: 4, yellow: 10 }
  : kind === 'sld' ? { kind: 'sld', label, fields: [], options: [], facit: '', min: 1950, max: 2025, step: 1, unit: '', answer: '', green: 0, yellow: 2 }
  : kind === 'ord' ? { kind: 'ord', label, fields: [], options: [], facit: '', items: ['', '', ''], all: false }
  : kind === 'brain' ? { kind: 'brain', label, fields: [], options: [], facit: '', items: ['', '', ''], max: '', bonus: 1 }
  : kind === 'buzz' ? { kind: 'buzz', label, fields: [], options: [], facit: '', answer: '', mode: 'shout', pts: 1 }
  : kind === 'live' ? { kind: 'live', label, fields: [], options: [], facit: '', bonus: 2 }
  : kind === 'seg' ? segFix({ kind: 'seg', label, fields: [], options: [], cols: ['Artist', 'Låt'], rows: 8, any: true, facit: [] })
  : { kind: 'text', label, fields: ['Svar'], facit: [''], options: [] }
// Segment: se till att facit är ett rutnät med rätt antal rader och kolumner
export function segFix(q) {
  q.cols = (q.cols || ['Svar']).slice(0, SEG_MAX_COLS); if (!q.cols.length) q.cols = ['Svar']
  q.rows = Math.max(1, Math.min(SEG_MAX_ROWS, Math.round(Number(q.rows) || 1)))
  q.facit = Array.from({ length: q.rows }, (_, r) => q.cols.map((_, j) => String(q.facit?.[r]?.[j] ?? '')))
  return q
}
// En fråga i presentationen -> som den sparas i quizet (och som lagen ser den)
export function deckToQuiz(q) {
  if (q.kind === 'seg') {
    segFix(q)
    return { kind: 'text', label: q.label, options: [], facit: q.facit.flat(),
      fields: q.facit.flatMap((_, r) => q.cols.map(c => `${r + 1}. ${c}`)), layout: { cols: [...q.cols], rows: q.rows, any: !!q.any } }
  }
  if (q.kind === 'pin') {
    const n = (x, d) => { const v = Number(String(x ?? '').replace(',', '.')); return String(x ?? '').trim() !== '' && Number.isFinite(v) ? v : d }
    return { kind: 'text', label: q.label, fields: ['x', 'y'], options: [], facit: [q.x ?? null, q.y ?? null, n(q.green, 0), n(q.yellow, 0)],
      layout: { pin: { img: q.img || '', ar: Number(q.ar) || 1 } } }
  }
  if (q.kind === 'sld') {
    const n = (x, d) => { const v = Number(String(x ?? '').replace(',', '.')); return String(x ?? '').trim() !== '' && Number.isFinite(v) ? v : d }
    return { kind: 'text', label: q.label, fields: ['Svar'], options: [], facit: [n(q.answer, null), n(q.green, 0), n(q.yellow, 0)],
      layout: { slider: { min: n(q.min, 0), max: n(q.max, 100), step: n(q.step, 1) || 1, unit: String(q.unit || '').trim() } } }
  }
  if (q.kind === 'brain') {
    // Kasta in: facit är listan med alla rätta svar. Tom spärr = obegränsat antal förslag.
    const n = x => { const v = Number(String(x ?? '').replace(',', '.')); return String(x ?? '').trim() !== '' && Number.isFinite(v) ? v : null }
    const mx = n(q.max)
    return { kind: 'text', label: q.label, fields: ['Svar'], options: [], facit: (q.items || []).map(x => String(x).trim()).filter(Boolean),
      layout: { brain: { max: mx == null ? null : Math.round(mx), bonus: n(q.bonus) ?? 0 } } }
  }
  if (q.kind === 'buzz') {
    // Snabbhetsfråga: ett svarsfält (används bara i Skriv först). Facit är en lapp till värdarna i Ropa ut.
    const p = Number(String(q.pts ?? '').replace(',', '.'))
    return { kind: 'text', label: q.label, fields: ['Svar'], options: [], facit: [String(q.answer || '').trim()],
      layout: { buzz: { mode: q.mode === 'write' ? 'write' : 'shout', pts: String(q.pts ?? '').trim() !== '' && Number.isFinite(p) ? p : 1 } } }
  }
  if (q.kind === 'live') {
    // Livefråga: rubriken är det enda lagen ser tills värdarna skickar frågan under kvällen
    const b = Number(String(q.bonus ?? '').trim().replace(',', '.'))
    return { kind: 'text', label: q.label, fields: ['Svar'], options: [], facit: [''], live: { bonus: Number.isFinite(b) ? b : 0 } }
  }
  if (q.kind === 'ord') {
    const items = (q.items || []).map(x => String(x).trim()).filter(Boolean)
    return { kind: 'text', label: q.label, fields: items.map((_, i) => String(i + 1)), facit: items, options: shuffled(items), layout: { order: true, all: !!q.all } }
  }
  if (isChoice(q)) return { kind: 'mc', label: q.label, fields: [], facit: q.facit || '', options: q.kind === 'tf' ? [...TF] : [...q.options] }
  return { kind: 'text', label: q.label, fields: [...q.fields], facit: [...q.facit], options: [] }
}
// Blanda sakerna likadant varje gång (samma saker ger samma ordning), och aldrig i rätt ordning
function shuffled(items) {
  let h = 2166136261
  for (const c of items.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const a = [...items], rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) / 4294967296)
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  if (a.length > 1 && a.every((x, i) => x === items[i])) a.push(a.shift())
  return a
}
const deckQ = q => q.kind === 'mc' && q.options.length === 2 && q.options[0] === TF[0] && q.options[1] === TF[1] ? 'tf' : q.kind

// Texter som hänger ihop med frågan: ändras frågan i panelen ändras texten på slajden
const nrItem = () => textItem('Fråga', { x: 5, y: 5, w: 40, h: 10, size: 2.6, align: 'left', color: '#ffcf33', bind: 'nr' })
const labelItem = mc => textItem('', { y: mc ? 18 : 30, h: mc ? 34 : 40, bind: 'label' })
const optItem = () => textItem('', { y: 56, h: 38, size: 3.4, bold: false, bind: 'options' })
const titleItem = () => textItem('', { size: 7, y: 35, h: 30, bind: 'title' })

// Ge en slajd rätt typ. Tomma slajdar får färdiga texter att utgå ifrån.
export function setKind(s, kind) {
  s.kind = kind
  const empty = !s.items.length
  if (kind === 'question') {
    s.q ||= blankQ()
    if (empty) s.items.push(nrItem(), labelItem(isChoice(s.q)))
    if (isChoice(s.q) && !s.items.some(i => i.bind === 'options') && s.items.some(i => i.bind === 'label')) s.items.push(optItem())
  }
  if (kind === 'round' && empty) s.items.push(titleItem())
}

// Livefrågan: när den är skickad byts rubriken på slajden mot frågan, och alternativen läggs till.
// live: { label, options } från databasen, eller null om frågan inte är skickad (då visas slajden som den är).
export function liveSlide(s, live) {
  if (!s || !live?.label) return s
  const opts = (live.options || []).filter(Boolean), n = live.label.length
  const items = (s.items || []).filter(it => it.bind !== 'options').map(it => ({ ...it }))
  let it = items.find(x => x.bind === 'label')
  if (!it) items.push(it = labelItem(false))
  delete it.runs; delete it.rot
  Object.assign(it, { text: live.label, x: 6, w: 88, y: opts.length ? 16 : 24, h: opts.length ? 34 : 56, size: n > 160 ? 3 : n > 80 ? 3.8 : 5 })
  if (opts.length) items.push({ ...optItem(), y: 52, h: 42, text: opts.map((o, k) => `${'ABCDEF'[k]}. ${o}`).join('\n'), color: it.color, ...(it.color2 ? { color2: it.color2, ca: it.ca } : {}), font: it.font })
  return { ...s, items }
}

// Uppdatera de kopplade texterna på alla slajdar
export function applyBinds(deck) {
  for (const s of deck.slides) for (const it of s.items) {
    if (!it.bind) continue
    if (it.bind === 'label' && s.q) retext(it, s.q.label || (s.q.kind === 'live' ? 'Skriv rubriken i panelen till höger' : 'Skriv frågan i panelen till höger'))
    if (it.bind === 'options' && s.q) retext(it, s.q.kind === 'tf' ? 'Sant eller falskt?' : s.q.kind === 'mc' ? s.q.options.filter(o => o.trim()).map((o, k) => `${'ABCDEF'[k]}. ${o}`).join('\n') : '')
    if (it.bind === 'nr') retext(it, s.kind === 'question' && s.ref?.n ? `Fråga ${s.ref.n}` : 'Fråga')
    if (it.bind === 'title' && s.kind === 'round') retext(it, s.title || 'Rundans namn')
  }
}

// Läs ut rundor och frågor ur presentationen, och märk varje slajd med vilken runda och fråga den hör till.
// En fråga utan rundstart blir sin egen runda. Efter en rundstart hör frågorna till den rundan, fram till
// nästa rundstart eller den första frågan som är markerad solo (då är frågorna efter den också ensamma).
// Numren är löpande genom hela quizet.
export function quizFromDeck(deck) {
  const rounds = []
  let r = null, n = 0, g = 0, ended = false
  for (const s of deck.slides) {
    s.ref = null
    if (s.kind === 'round') { r = { title: s.title || '', questions: [] }; rounds.push(r); ended = false; s.ref = { r: rounds.length, g: ++g } }
    else if (s.kind === 'question') {
      n++
      if (r?.questions.length && s.solo) { r = null; ended = true }
      if (ended) s.solo = true; else delete s.solo
      const q = deckToQuiz(s.q || blankQ())
      if (r) { r.questions.push(q); s.ref = { r: rounds.length, q: r.questions.length, n, g } }
      else { rounds.push({ title: soloTitle(n), solo: true, questions: [q] }); s.ref = { r: rounds.length, q: 1, n } }
    } else if (rounds.length) s.ref = { r: rounds.length }
  }
  return rounds
}

// En fråga som läggs till eller flyttas hamnar i samma runda som frågan (eller rundstarten) närmast före
export function settle(deck, i) {
  const s = deck.slides[i]; if (s?.kind !== 'question') return
  const prev = deck.slides.slice(0, i).findLast(x => x.kind === 'question' || x.kind === 'round')
  if (prev?.solo && prev.kind === 'question') s.solo = true; else delete s.solo
}

// Gör om frågorna i quizet (från frågeredigeraren) till slajdar: en frågeslajd per fråga, och en rundstart före frågor som hör ihop
export function slidesFromQuiz(rounds) {
  const out = []
  rounds.forEach(r => {
    const solo = isSolo(r.title, r.questions.length)
    if (!solo) { const rs = blankSlide('round'); rs.title = r.title; setKind(rs, 'round'); out.push(rs) }
    r.questions.forEach(q => {
      const s = blankSlide('question')
      const label = stripNo(q.label)
      const nc = q.layout?.cols?.length || 1
      s.q = q.live ? { ...blankQ('live', q.live.title || label), bonus: q.live.bonus ?? 0 }
        : q.layout?.pin ? { kind: 'pin', label, fields: [], options: [], facit: '', img: q.layout.pin.img, ar: q.layout.pin.ar, x: q.facit[0], y: q.facit[1], green: q.facit[2], yellow: q.facit[3] }
        : q.layout?.slider ? { kind: 'sld', label, fields: [], options: [], facit: '', ...q.layout.slider, answer: q.facit[0], green: q.facit[1], yellow: q.facit[2] }
        : q.layout?.order ? { kind: 'ord', label, fields: [], options: [], facit: '', items: [...q.facit], all: !!q.layout.all }
        : q.layout?.buzz ? { kind: 'buzz', label, fields: [], options: [], facit: '', answer: q.facit[0] || '', mode: q.layout.buzz.mode, pts: q.layout.buzz.pts ?? 1 }
        : q.layout?.brain ? { kind: 'brain', label, fields: [], options: [], facit: '', items: [...q.facit], max: q.layout.brain.max ?? '', bonus: q.layout.brain.bonus ?? 0 }
        : q.layout ? segFix({ kind: 'seg', label, fields: [], options: [], cols: [...q.layout.cols], rows: q.layout.rows, any: !!q.layout.any,
            facit: Array.from({ length: q.layout.rows }, (_, r) => q.facit.slice(r * nc, r * nc + nc)) })
        : q.kind === 'mc' ? { kind: deckQ(q), label, fields: [], facit: q.facit, options: [...q.options] }
        : { kind: 'text', label, fields: [...q.fields], facit: [...q.facit], options: [] }
      if (solo && out.some(x => x.kind === 'round')) s.solo = true
      setKind(s, 'question'); out.push(s)
    })
  })
  return out
}

// Alla bildadresser i en presentation, för att kunna ladda dem i förväg
export const imageUrls = deck => [...new Set((deck?.slides || []).flatMap(s => [s.bgImage, ...(s.items || []).filter(i => i.type === 'image' || i.type === 'video').map(i => i.type === 'video' ? i.poster : i.src)]).filter(u => url(u)))]

// Ladda bilderna i förväg, så de syns direkt när bilden byts
const warmed = new Set()
export function preload(urls) {
  urls.forEach(u => { if (!warmed.has(u)) { warmed.add(u); const i = new Image(); i.src = u } })
}

// ---------- Uppladdning ----------
const MAX = 1920   // längsta sida i pixlar, räcker för en projektor i full HD

function loadImage(file) {
  return new Promise((res, rej) => {
    const i = new Image(), u = URL.createObjectURL(file)
    i.onload = () => { URL.revokeObjectURL(u); res(i) }
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Bilden gick inte att läsa. Prova en JPG eller PNG.')) }
    i.src = u
  })
}

// Krymp bilden innan den laddas upp, så den tar lite plats och laddar snabbt i mobilerna.
// GIF:ar lämnas orörda så att animationen följer med.
async function shrink(file) {
  const img = await loadImage(file)
  const ratio = img.naturalWidth / img.naturalHeight
  if (file.type === 'image/gif') return { blob: file, type: 'image/gif', ext: 'gif', ratio }
  const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  const png = file.type === 'image/png'   // PNG kan ha genomskinlig bakgrund, t.ex. en logga
  const type = png ? 'image/png' : 'image/jpeg'
  const blob = await new Promise(r => c.toBlob(r, type, 0.85))
  // Blev PNG:en större än originalet behåller vi originalet
  if (png && file.size < blob.size && scale === 1) return { blob: file, type, ext: 'png', ratio }
  return { blob, type, ext: png ? 'png' : 'jpg', ratio }
}

export async function uploadImage(file, quizId) {
  if (!file.type.startsWith('image/')) throw new Error('Det där är ingen bild')
  const { blob, type, ext, ratio } = await shrink(file)
  if (blob.size > 10 * 1024 * 1024) throw new Error('Bilden är större än 10 MB')
  const path = `${quizId}/${uid()}.${ext}`
  const { error } = await sb.storage.from('media').upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false })
  if (error) throw error
  return { url: sb.storage.from('media').getPublicUrl(path).data.publicUrl, ratio, kb: Math.round(blob.size / 1024) }
}

// ---------- Ljud ----------
// Ljudfiler hör till en slajd (slide.audio) och spelas bara från värddatorn, aldrig i mobilerna.
export const AUDIO_MAX_MB = 25
export async function uploadAudio(file, quizId) {
  if (!file.type.startsWith('audio/') && !/\.(mp3|m4a|aac|wav|ogg|oga|flac|webm)$/i.test(file.name)) throw new Error(`${file.name} är ingen ljudfil`)
  if (file.size > AUDIO_MAX_MB * 1024 * 1024) throw new Error(`${file.name} är större än ${AUDIO_MAX_MB} MB`)
  const ext = (file.name.match(/\.([a-z0-9]{2,5})$/i)?.[1] || 'mp3').toLowerCase()
  const type = file.type || { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm' }[ext] || 'audio/mpeg'
  const path = `${quizId}/ljud/${uid()}.${ext}`
  const { error } = await sb.storage.from('media').upload(path, file, { contentType: type, cacheControl: '31536000', upsert: false })
  if (error) throw error
  return { id: uid(), url: sb.storage.from('media').getPublicUrl(path).data.publicUrl, name: file.name.replace(/\.[^.]+$/, ''), kb: Math.round(file.size / 1024) }
}
export const audioClips = deck => (deck?.slides || []).flatMap((s, i) => (s.audio || []).filter(a => url(a.url)).map(a => ({ ...a, slide: s.id, nr: i + 1 })))

// ---------- Video ----------
// Egna videofiler (högst 50 MB) eller länkar från YouTube och Vimeo. Videon spelas bara på storbilden.
export const VIDEO_MAX_MB = 50
export function parseVideoLink(text) {
  const t = (text || '').trim()
  let m = t.match(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{6,20})/i)
  if (m) return { p: 'youtube', id: m[1] }
  m = t.match(/^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d{5,12})/i)
  if (m) return { p: 'vimeo', id: m[1] }
  return null
}
export const videoItem = (o = {}) => ({ type: 'video', x: 20, y: 20, w: 60, h: 60, fit: 'contain', autoplay: false, ...o })

// Läs in videon lokalt först: går den att spela i webbläsaren, hur stor är den, och ta en stillbild
function probe(file) {
  return new Promise((ok, fail) => {
    const v = document.createElement('video'), src = URL.createObjectURL(file)
    const done = (f, x) => { URL.revokeObjectURL(src); f(x) }
    v.muted = true; v.playsInline = true; v.preload = 'auto'
    v.onerror = () => done(fail, new Error(`${file.name} går inte att spela i webbläsaren. Exportera den som MP4 (H.264), t.ex. med HandBrake.`))
    v.onloadedmetadata = () => { if (!v.videoWidth) return v.onerror(); v.currentTime = Math.min(1, (v.duration || 2) / 10) }
    v.onseeked = () => {
      const w = Math.min(1280, v.videoWidth), h = Math.round(w * v.videoHeight / v.videoWidth)
      const c = document.createElement('canvas'); c.width = w; c.height = h
      c.getContext('2d').drawImage(v, 0, 0, w, h)
      c.toBlob(b => done(ok, { poster: b, ratio: v.videoWidth / v.videoHeight, dur: v.duration }), 'image/jpeg', 0.8)
    }
    v.src = src
  })
}
export async function uploadVideo(file, quizId, onStep = () => {}) {
  if (!file.type.startsWith('video/') && !/\.(mp4|m4v|webm|mov)$/i.test(file.name)) throw new Error(`${file.name} är ingen videofil`)
  const mb = file.size / 1024 / 1024
  if (mb > VIDEO_MAX_MB) throw new Error(`${file.name} är ${Math.round(mb)} MB. Högst ${VIDEO_MAX_MB} MB går, så korta klippet eller exportera det i 720p.`)
  onStep('Kollar videon…')
  const { poster, ratio } = await probe(file)
  const ext = (file.name.match(/\.([a-z0-9]{2,4})$/i)?.[1] || 'mp4').toLowerCase()
  const type = file.type || { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }[ext] || 'video/mp4'
  const base = `${quizId}/video/${uid()}`
  onStep(`Laddar upp videon (${mb.toFixed(1)} MB)…${mb > 10 ? ' Det kan ta en stund.' : ''}`)
  const st = sb.storage.from('media')
  const [a, b] = await Promise.all([
    st.upload(`${base}.${ext}`, file, { contentType: type, cacheControl: '31536000', upsert: false }),
    st.upload(`${base}.jpg`, poster, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })])
  if (a.error) throw a.error
  return { src: st.getPublicUrl(`${base}.${ext}`).data.publicUrl, poster: b.error ? null : st.getPublicUrl(`${base}.jpg`).data.publicUrl, ratio, mb, name: file.name.replace(/\.[^.]+$/, '') }
}
export const videoUrls = deck => [...new Set((deck?.slides || []).flatMap(s => (s.items || []).filter(i => i.type === 'video' && url(i.src)).map(i => i.src)))]

// På storbilden: byt stillbilderna mot riktiga spelare. cache: url -> lokal kopia (blob) om den hunnit laddas ner.
export function activateVideos(stage, slide, cache = new Map(), start = false, vol = 1) {
  stage?.querySelectorAll('.st-vid').forEach(el => {
    const it = slide.items[+el.dataset.i]; if (!it) return
    const fit = it.fit === 'cover' ? 'cover' : 'contain', auto = start && it.autoplay ? 1 : 0
    if (it.embed?.p === 'youtube' && /^[\w-]{6,20}$/.test(it.embed.id))
      el.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${it.embed.id}?enablejsapi=1&controls=0&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3&autoplay=${auto}&origin=${encodeURIComponent(location.origin)}" allow="autoplay; encrypted-media; fullscreen" title="Video"></iframe>`
    else if (it.embed?.p === 'vimeo' && /^\d+$/.test(it.embed.id))
      el.innerHTML = `<iframe src="https://player.vimeo.com/video/${it.embed.id}?controls=0&dnt=1&title=0&byline=0&portrait=0&autoplay=${auto}" allow="autoplay; fullscreen" title="Video"></iframe>`
    else if (url(it.src)) {
      el.innerHTML = `<video playsinline preload="auto" style="object-fit:${fit}" ${url(it.poster) ? `poster="${esc(it.poster)}"` : ''}></video>`
      const v = el.querySelector('video'); v.src = cache.get(it.src) || it.src
      v.volume = vol
      if (auto) v.play().catch(() => {})
    }
    // YouTube och Vimeo tar bara emot volymen när spelaren har startat, så den skickas några gånger
    const f = el.querySelector('iframe')
    if (f) f.addEventListener('load', () => [300, 1500, 4000].forEach(ms => setTimeout(() => setVideoVolume(stage, vol, el), ms)), { once: true })
    el.classList.add('live')
  })
}
// Volymen (0–1) på videorna på storbilden, egna filer som YouTube och Vimeo
export function setVideoVolume(stage, vol, only = null) {
  const v01 = Math.max(0, Math.min(1, Number(vol) || 0))
  ;(only ? [only] : [...(stage?.querySelectorAll('.st-vid') || [])]).forEach(el => {
    const v = el.querySelector('video'), f = el.querySelector('iframe')
    if (v) { v.volume = v01; v.muted = false }
    else if (f?.src.includes('youtube')) f.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [Math.round(v01 * 100)] }), '*')
    else if (f) f.contentWindow?.postMessage(JSON.stringify({ method: 'setVolume', value: v01 }), '*')
  })
}
// Styr en video på storbilden: play, pause eller restart
export function controlVideo(stage, i, cmd) {
  const el = stage?.querySelector(`.st-vid[data-i="${i}"]`); if (!el) return Promise.resolve()
  const v = el.querySelector('video'), f = el.querySelector('iframe')
  if (v) {
    if (cmd === 'restart') v.currentTime = 0
    return cmd === 'pause' ? Promise.resolve(v.pause()) : v.play()
  }
  if (f?.src.includes('youtube')) {
    const send = (func, args = []) => f.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*')
    if (cmd === 'restart') send('seekTo', [0, true])
    send(cmd === 'pause' ? 'pauseVideo' : 'playVideo')
  } else if (f) {
    const send = (method, value) => f.contentWindow?.postMessage(JSON.stringify(value === undefined ? { method } : { method, value }), '*')
    if (cmd === 'restart') send('setCurrentTime', 0)
    send(cmd === 'pause' ? 'pause' : 'play')
  }
  return Promise.resolve()
}
