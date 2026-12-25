// Para ihop: laget drar linjer mellan sakerna till vänster och sakerna till höger. Hör ihop med migration 045.
//
// Sparas som en fritextfråga med layout { pair: { left, limgs, rimgs }, all }:
//   fields  = sakerna till vänster (samma som pair.left)
//   options = sakerna till höger, blandade, med de falska alternativen inblandade
//   facit   = rätt sak till höger för varje sak till vänster, och lagets svar har samma form ('' = ingen linje)
//   limgs, rimgs = en bild per sak ('' = ingen). all = allt måste vara rätt för att ge poäng.
// En bild utan text heter "Bild 1" (vänster) eller "Bild A" (höger) i databasen, så att namnet inte avslöjar något.
import { esc } from './ui.js'

export const PAIR_MIN = 3, PAIR_MAX = 8, FAKE_MAX = 3   // högst åtta rutor per sida, falska inräknade
export const PAIR_COLORS = ['#ff7b8f', '#4dabf7', '#f5b700', '#40c06a', '#c77dff', '#ff922b', '#22c3c3', '#a0a86a']
const LET = 'ABCDEFGH'
const isPair = q => !!q?.layout?.pair
const img = u => /^https:\/\/[^\s"'()<>\\]+$/.test(u || '') ? u : ''
const txt = x => String(x ?? '').trim()

// ---------- Frågan i redigeraren ----------
// { kind: 'pair', pairs: [{ l, li, r, ri }], fakes: [{ r, ri }], all }   l och r är texterna, li och ri bilderna
export const blankPair = label => ({ kind: 'pair', label, fields: [], options: [], facit: '', all: false, fakes: [],
  pairs: Array.from({ length: 4 }, () => ({ l: '', li: '', r: '', ri: '' })) })
// shuffle blandar en lista likadant varje gång (se slides.js)
export function pairToQuiz(q, shuffle) {
  const pairs = (q.pairs || []).filter(p => txt(p.l) || p.li || txt(p.r) || p.ri), fakes = (q.fakes || []).filter(f => txt(f.r) || f.ri)
  const right = [...pairs, ...fakes].map((p, i) => ({ t: txt(p.r), img: p.ri || '', key: `${i}|${txt(p.r)}|${p.ri || ''}` }))
  const order = shuffle(right.map(x => x.key)).map(k => right.find(x => x.key === k))
  order.forEach((x, i) => { x.name = x.t || (x.img ? `Bild ${LET[i] || i + 1}` : '') })
  const left = pairs.map((p, i) => txt(p.l) || (p.li ? `Bild ${i + 1}` : ''))
  return { kind: 'text', label: q.label, fields: left, options: order.map(x => x.name), facit: pairs.map((_, i) => right[i].name),
    layout: { pair: { left, limgs: pairs.map(p => p.li || ''), rimgs: order.map(x => x.img) }, all: !!q.all } }
}
export function pairFromQuiz(q, label) {
  const { limgs, rimgs } = q.layout.pair, right = o => { const i = q.options.indexOf(o), u = rimgs?.[i] || ''; return { r: u && o === `Bild ${LET[i]}` ? '' : o, ri: u } }
  return { ...blankPair(label), all: !!q.layout.all, fakes: q.options.filter(o => !q.facit.includes(o)).map(right),
    pairs: q.fields.map((f, i) => ({ l: limgs?.[i] && f === `Bild ${i + 1}` ? '' : f, li: limgs?.[i] || '', ...right(q.facit[i]) })) }
}
// Vad som saknas innan det går att spara
export function pairIssues(q, bad) {
  const n = q.fields.length, twice = a => new Set(a.map(x => x.toLowerCase())).size !== a.length
  if (n < PAIR_MIN) return bad(`minst ${PAIR_MIN} par`)
  if (q.fields.some(f => !f) || q.facit.some(f => !f)) return bad('ett par saknar text eller bild på ena sidan')
  if (q.options.length > PAIR_MAX) bad(`högst ${PAIR_MAX} rutor per sida, falska alternativ inräknade`)
  if (twice(q.fields) || twice(q.options)) bad('två rutor är likadana')
}

// ---------- Så ser sakerna ut ----------
const leftOf = (q, i) => { const u = img(q.layout.pair.limgs?.[i]), t = q.layout.pair.left[i]; return { u, t: u && t === `Bild ${i + 1}` ? '' : t } }
const rightOf = (q, k) => { const u = img(q.layout.pair.rimgs?.[k]), t = q.options?.[k] ?? ''; return { u, t: u && t === `Bild ${LET[k]}` ? '' : t } }
const face = x => `${x.u ? `<img src="${esc(x.u)}" alt="" draggable="false">` : ''}${x.t ? `<span>${esc(x.t)}</span>` : ''}`
// Liten bild till rättningen och facit. Ger inget när saken bara är text.
const pic = x => x.u ? `<span class="mcth kp-th"><img src="${esc(x.u)}" alt="" draggable="false"></span>` : ''
export const leftPic = (q, i) => pic(leftOf(q, i))
export const rightPic = (q, o) => { const k = (q.options || []).indexOf(o); return k < 0 ? '' : pic(rightOf(q, k)) }
export const leftText = (q, i) => leftOf(q, i).t
export const rightText = (q, o) => { const k = (q.options || []).indexOf(o); return k < 0 ? txt(o) : rightOf(q, k).t }
export const pairPics = q => isPair(q) && [...(q.layout.pair.limgs || []), ...(q.layout.pair.rimgs || [])].some(Boolean)
// Facit på en rad, med bilderna: Paella – bilden
export const pairFacitHTML = (q, facit) => `<div class="mcchips">${q.fields.map((_, i) => `<span class="mcchip">${leftPic(q, i)}${leftText(q, i) ? `<span>${esc(leftText(q, i))}</span>` : ''}<b>–</b>${rightPic(q, facit[i])}${rightText(q, facit[i]) ? `<span>${esc(rightText(q, facit[i]))}</span>` : ''}</span>`).join('')}</div>`

// ---------- Linjerna ----------
const curve = (a, z) => { const k = (z[0] - a[0]) * .45, r = v => Math.round(v * 10) / 10; return `M${r(a[0])},${r(a[1])}C${r(a[0] + k)},${r(a[1])} ${r(z[0] - k)},${r(z[1])} ${r(z[0])},${r(z[1])}` }

// ---------- Kopplingsschemat i mobilen ----------
// el: rutan att rita i. o: { onSet(i, sak eller ''), onSel(), onDrag(läge eller null) }. Laget drar en linje, eller trycker på två saker.
// Svarar med ett objekt som ritas om med set({ vals, locked, ghosts }). ghosts: lagkompisar som drar just nu, { namn, i, k, y }.
export function pairBoard(el, q, o) {
  const left = q.fields.map((_, i) => i), right = q.options.map((_, k) => k)
  let vals = [], locked = false, ghosts = [], drag = null, sel = null
  const cell = (s, i, x) => `<div class="kp-w ${s}" data-s="${s}" data-i="${i}"><button type="button" class="kp-it${x.u ? ' pic' : ''}">${face(x)}</button><b class="kp-n" aria-hidden="true">${s === 'l' ? i + 1 : ''}</b></div>`
  el.innerHTML = `<div class="kp-col">${left.map(i => cell('l', i, leftOf(q, i))).join('')}</div><div class="kp-col">${right.map(k => cell('r', k, rightOf(q, k))).join('')}</div><svg aria-hidden="true"></svg>`
  const svg = el.querySelector('svg'), W = { l: [...el.querySelectorAll('.kp-w.l')], r: [...el.querySelectorAll('.kp-w.r')] }
  const owner = k => vals.findIndex(v => v && v === q.options[k]), linkOf = i => vals[i] ? q.options.indexOf(vals[i]) : -1
  const nameL = i => leftOf(q, i).t || `bild ${i + 1}`, nameR = k => rightOf(q, k).t || `bild ${LET[k]}`

  function paint() {
    for (const s of ['l', 'r']) W[s].forEach((w, x) => {
      const i = s === 'l' ? (linkOf(x) >= 0 ? x : -1) : owner(x), on = i >= 0, b = w.firstChild
      w.classList.toggle('on', on); w.style.setProperty('--c', on ? PAIR_COLORS[i] : '')
      w.classList.toggle('sel', !!sel && sel.s === s && sel.i === x)
      w.classList.toggle('snap', !!drag?.to && drag.to.s === s && drag.to.i === x)
      if (s === 'r') w.lastChild.textContent = on ? i + 1 : ''
      b.disabled = locked
      b.setAttribute('aria-pressed', !!sel && sel.s === s && sel.i === x)
      b.setAttribute('aria-label', s === 'l' ? `${nameL(x)}${on ? `, linje till ${nameR(linkOf(x))}` : ', ingen linje'}` : `${nameR(x)}${on ? `, linje till ${nameL(i)}` : ', ingen linje'}`)
    })
    wires()
  }
  // Punkten där linjen fäster, räknat från rutans hörn
  const pin = (s, i, b) => { const r = W[s][i].firstChild.getBoundingClientRect(); return [(s === 'l' ? r.right : r.left) - b.left, r.top + r.height / 2 - b.top] }
  function wires() {
    const b = el.getBoundingClientRect(); if (!b.width) return
    const line = (a, z, c, x = '') => { const d = curve(a, z); return `<path class="cas" d="${d}"/><path d="${d}" stroke="${c}" ${x}/>` }
    let h = ''
    left.forEach(i => { const k = linkOf(i); if (k >= 0 && !(drag?.to && drag.s === 'l' && drag.i === i)) h += line(pin('l', i, b), pin('r', k, b), PAIR_COLORS[i]) })
    for (const g of ghosts) {
      const W1 = W[g.s]?.[g.i]; if (!W1) continue
      const a = pin(g.s, g.i, b), end = pin(g.s === 'l' ? 'r' : 'l', 0, b), z = [a[0] + (end[0] - a[0]) * g.k, g.y * b.height], c = g.s === 'l' ? PAIR_COLORS[g.i] : 'var(--ink)'
      const w = Math.min(90, g.name.length * 8 + 16)
      h += line(...(g.s === 'l' ? [a, z] : [z, a]), c, 'stroke-dasharray="2 9"') + `<g transform="translate(${z[0]} ${z[1]})"><circle r="8" fill="${c}"/><rect x="${-w / 2}" y="-32" width="${w}" height="21" rx="10"/><text y="-17" text-anchor="middle">${esc(g.name.slice(0, 10))}</text></g>`
    }
    if (drag?.moved) {
      const a = pin(drag.s, drag.i, b), z = drag.to ? pin(drag.to.s, drag.to.i, b) : [drag.x - b.left, drag.y - b.top], c = drag.s === 'l' ? PAIR_COLORS[drag.i] : drag.to ? PAIR_COLORS[drag.to.i] : 'var(--ink)'
      h += line(...(drag.s === 'l' ? [a, z] : [z, a]), c) + `<circle cx="${z[0]}" cy="${z[1]}" r="9" fill="${c}"/>`
    }
    svg.innerHTML = h
  }
  function connect(s, i, k) { sel = null; const [a, b] = s === 'l' ? [i, k] : [k, i]; if (vals[a] !== q.options[b]) o.onSet(a, q.options[b]); paint(); o.onSel() }
  function tap(s, i) {
    if (locked) return
    if (sel && sel.s !== s) return connect(sel.s, sel.i, i)
    sel = sel?.i === i ? null : { s, i }; paint(); o.onSel()
  }
  el.addEventListener('pointerdown', e => {
    const w = e.target.closest('.kp-w'); if (!w || locked || drag || e.button > 0) return
    drag = { id: e.pointerId, s: w.dataset.s, i: +w.dataset.i, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }
    try { el.setPointerCapture(e.pointerId) } catch {}
  })
  el.addEventListener('pointermove', e => {
    const d = drag; if (!d || d.id !== e.pointerId) return
    d.x = e.clientX; d.y = e.clientY
    if (!d.moved && Math.hypot(d.x - d.x0, d.y - d.y0) < 9) return
    if (!d.moved) { d.moved = true; sel = null }
    // Det räcker att fingret kommer förbi mitten: då fastnar linjen på den närmaste saken på andra sidan
    const b = el.getBoundingClientRect(), half = b.left + b.width / 2, t = d.s === 'l' ? 'r' : 'l'
    let to = null, best = Infinity
    if (d.s === 'l' ? d.x > half : d.x < half) W[t].forEach((w, i) => { const r = w.getBoundingClientRect(), m = Math.abs(r.top + r.height / 2 - d.y); if (m < best) { best = m; to = { s: t, i } } })
    const was = d.to?.i; d.to = to
    if (was !== to?.i) paint(); else wires()
    const a = pin(d.s, d.i, b), end = pin(t, to?.i ?? 0, b)
    o.onDrag({ s: d.s, i: d.i, k: to ? 1 : Math.max(0, Math.min(1, (d.x - b.left - a[0]) / (end[0] - a[0]))), y: to ? end[1] / b.height : Math.max(0, Math.min(1, (d.y - b.top) / b.height)) })
  })
  const end = (e, off) => {
    const d = drag; if (!d || d.id !== e.pointerId) return
    drag = null; if (d.moved) o.onDrag(null)
    if (locked) return paint()
    if (off) return paint()
    if (!d.moved) return tap(d.s, d.i)
    if (d.to) connect(d.s, d.i, d.to.i); else { paint(); o.onSel() }
  }
  el.addEventListener('pointerup', e => end(e)); el.addEventListener('pointercancel', e => end(e, true))
  // Tangentbord och skärmläsare: knapparna trycks utan att ett finger har varit på skärmen
  el.addEventListener('click', e => { const w = e.target.closest('.kp-w'); if (w && e.detail === 0 && !e.pointerType) tap(w.dataset.s, +w.dataset.i) })
  new ResizeObserver(wires).observe(el)
  paint()
  return {
    set(x) { vals = x.vals || []; ghosts = x.ghosts || []; if (x.locked && !locked) { sel = null; drag = null } locked = !!x.locked; paint() },
    // Den valda saken: { i: raden till vänster om den har en linje, annars null }, eller null om inget är valt
    get sel() { if (!sel) return null; const i = sel.s === 'l' ? (linkOf(sel.i) >= 0 ? sel.i : -1) : owner(sel.i); return { i: i < 0 ? null : i } },
    unsel() { sel = null; paint() },
    get busy() { return !!drag }
  }
}
export const pairCount = vals => (vals || []).filter(v => txt(v)).length
export const EMPTY_PAIR = 'Dra en linje, eller tryck på en sak till vänster och en till höger. Hela laget ser linjerna.'

// ---------- Storbilden ----------
// Sakerna ligger jämnt fördelade i varje kolumn, så linjerna går att räkna ut utan att mäta.
const lcol = (q, l) => `<div class="kp-bcol">${q.fields.map((_, i) => { const x = leftOf(q, i); return `<div class="kp-bw"><div class="kp-b${x.u ? ' pic' : ''} ${l(i)}"><i>${i + 1}</i>${face(x)}</div></div>` }).join('')}</div>`
const rcol = (q, r) => `<div class="kp-bcol">${q.options.map((_, k) => { const x = rightOf(q, k), [c, more] = r(k); return `<div class="kp-bw"><div class="kp-b${x.u ? ' pic' : ''} ${c}">${face(x)}${more}</div></div>` }).join('')}</div>`
// På frågeslajden: bara sakerna, i samma ordning som i mobilen
export const slidePair = (q, shuffle) => { const z = pairToQuiz(q, shuffle); return { fields: z.fields, options: z.options, layout: { pair: z.layout.pair } } }
export const slidePairHTML = p => `<div class="kp-big slide">${lcol(p, () => '')}<div class="kp-mid"></div>${rcol(p, () => ['', ''])}</div>`
// Avslöjandet: de första k linjerna är ritade, den senaste ritas nu. flagsOf(i): flaggorna för lagen som hade rätt på rad i.
export function revealPair(d, k, flagsOf, fresh) {
  const n = d.fields.length, m = d.options.length, all = k >= n, at = d.fields.map((_, i) => d.options.indexOf(d.facit[i]))
  const line = i => `<svg class="${fresh && i === k - 1 ? 'new' : ''}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${curve([0, (i + .5) / n * 100], [100, (at[i] + .5) / m * 100])}" stroke="${PAIR_COLORS[i]}"/></svg>`
  return `<div class="kp-big">${lcol(d, i => i < k ? 'hit' : '')}<div class="kp-mid">${at.map((_, i) => i < k ? line(i) : '').join('')}</div>${rcol(d, j => { const i = at.indexOf(j)
    return i >= 0 ? [i < k ? `hit${fresh && i === k - 1 ? ' new' : ''}` : '', i < k ? `<em>${flagsOf(i)}</em>` : ''] : [all ? 'fake' : '', ''] })}</div>`
}
