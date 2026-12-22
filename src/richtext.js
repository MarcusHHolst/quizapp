// Format på delar av en text: storlek, färg, typsnitt och stil på bara några ord.
//
// Texten ligger kvar som vanligt i item.text, och utseendet på rutan i item.size, item.color och så vidare.
// Har någon del ett eget utseende finns också item.runs = [{ t: 'Vem ' }, { t: 'sjöng', color: '#ff0044', size: 8 }]
// där bitarna tillsammans är exakt samma text. Stämmer de inte (t.ex. om texten ändrats i en äldre version
// av appen) används bara rutans utseende, så texten blir aldrig fel.
// color2 är andra färgen om texten har en toning (tom = en färg), och ca är toningens riktning i grader eller 'r' för rund.
export const FMT = ['font', 'size', 'color', 'color2', 'ca', 'bold', 'italic', 'underline', 'strike']
const BASE = { font: 'Rubik', size: 4, color: '#ffffff', color2: '', ca: '180', bold: false, italic: false, underline: false, strike: false }

export const baseOf = it => Object.fromEntries(FMT.map(k => [k, it[k] ?? BASE[k]]))
export const hasRuns = it => Array.isArray(it.runs) && it.runs.length > 0 && it.runs.map(r => r?.t).join('') === it.text
export const runsOf = it => hasRuns(it) ? it.runs.map(r => ({ ...r })) : [{ t: it.text || '' }]

// Städa: släng format som är samma som rutans, slå ihop lika bitar och ta bort listan om ingen bit är speciell
export function setRuns(it, runs) {
  const base = baseOf(it), out = []
  for (const r of runs) {
    if (!r.t) continue
    const c = { t: r.t }
    for (const k of FMT) if (k in r && r[k] !== base[k]) c[k] = r[k]
    if (!(c.color2 ?? base.color2)) delete c.ca
    const p = out.at(-1), key = x => JSON.stringify(FMT.map(k => x[k]))
    if (p && key(p) === key(c)) p.t += c.t; else out.push(c)
  }
  if (out.some(r => Object.keys(r).length > 1)) it.runs = out; else delete it.runs
  if (!it.color2) { delete it.color2; delete it.ca }
}

// Dela bitarna så att a och b hamnar på en gräns
function split(runs, at) {
  const out = []; let n = 0
  for (const r of runs) {
    const k = at - n
    if (k > 0 && k < r.t.length) out.push({ ...r, t: r.t.slice(0, k) }, { ...r, t: r.t.slice(k) }); else out.push(r)
    n += r.t.length
  }
  return out
}
// Ändra formatet mellan a och b. fn får utseendet som gäller och svarar med det som ska ändras.
// Gäller det hela texten ändras rutans eget utseende.
export function format(it, a, b, fn) {
  const len = (it.text || '').length, base = baseOf(it), whole = a <= 0 && b >= len
  const runs = split(split(runsOf(it), a), b)
  let n = 0
  for (const r of runs) { const s = n; n += r.t.length; if (r.t && s >= a && n <= b) Object.assign(r, fn({ ...base, ...r })) }
  if (whole) Object.assign(it, fn(base))
  setRuns(it, runs)
}
// Utseendet mellan a och b: första bitens värden, och vilka som skiljer sig åt
export function formatAt(it, a, b) {
  const base = baseOf(it), hit = []; let n = 0
  for (const r of runsOf(it)) { const s = n; n += r.t.length; if (a === b ? s < a && a <= n || (!a && !s) : s < b && n > a) hit.push({ ...base, ...r }) }
  const f = hit[0] || base, mixed = new Set(FMT.filter(k => hit.some(h => h[k] !== f[k])))
  return { ...Object.fromEntries(FMT.map(k => [k, f[k]])), mixed }
}
// Byt texten men behåll formatet på det som är kvar (t.ex. när frågan ändras i panelen, eller Fråga 3 blir Fråga 4)
export function retext(it, text) {
  const old = it.text || ''
  if (old === text) return
  if (!hasRuns(it)) { delete it.runs; it.text = text; return }
  let p = 0, q = 0
  while (p < old.length && p < text.length && old[p] === text[p]) p++
  while (q < old.length - p && q < text.length - p && old[old.length - 1 - q] === text[text.length - 1 - q]) q++
  const runs = split(split(it.runs, p), old.length - q), out = []
  let n = 0, put = false, fmt = null
  const add = text.slice(p, text.length - q)
  for (const r of runs) {
    const s = n; n += r.t.length
    if (n <= p) { out.push(r); fmt = r; continue }
    if (!put) { out.push({ ...(s < old.length - q ? r : fmt || r), t: add }); put = true }
    if (s >= old.length - q) out.push(r)
  }
  if (!put) out.push({ ...fmt, t: add })
  it.text = text; setRuns(it, out)
}
export const wordAt = (text, at) => {
  const w = c => c != null && /[\p{L}\p{N}]/u.test(c); let a = at, b = at
  while (a > 0 && w(text[a - 1])) a--
  while (b < text.length && w(text[b])) b++
  return a < b ? [a, b] : null
}

// ---------- Läsa av texten medan man skriver i den ----------
// Går igenom det som står i rutan och ger bitarna, var varje bokstav ligger, och markeringens plats i texten.
const BLOCK = /^(LI|DIV|P)$/
export function readDOM(root, sel = null) {
  const runs = [], spots = []; let len = 0, blocks = 0, a = null, b = null
  const point = (node, i) => { if (!sel) return; if (sel.anchorNode === node && sel.anchorOffset === i) a = len; if (sel.focusNode === node && sel.focusOffset === i) b = len }
  const push = (t, f) => { runs.push({ ...f, t }); len += t.length }
  const walk = (el, f) => {
    const block = el === root || BLOCK.test(el.nodeName)
    if (block && el !== root && blocks++) push('\n', f)
    const from = runs.length
    if (el.dataset?.r) { try { f = JSON.parse(el.dataset.r) } catch {} }
    if (!el.childNodes.length) spots.push({ node: el, i: 0, s: len })
    el.childNodes.forEach((c, i) => {
      point(el, i)
      if (c.nodeType === 3) {
        const t = c.data   // Enter blir ett \n i texten eller en <br>, beroende på webbläsare
        spots.push({ node: c, s: len, e: len + t.length })
        if (sel?.anchorNode === c) a = len + sel.anchorOffset
        if (sel?.focusNode === c) b = len + sel.focusOffset
        if (t) push(t, f)
      } else if (c.nodeName === 'BR') { spots.push({ node: el, i, s: len }); push('\n', f) }
      else if (c.nodeType === 1) walk(c, f)
    })
    point(el, el.childNodes.length)
    // En sista radbrytning är bara webbläsarens sätt att visa en tom rad
    if (block && runs.length > from && runs.at(-1).t.endsWith('\n')) { const l = runs.at(-1); l.t = l.t.slice(0, -1); len-- }
  }
  walk(root, {})
  const text = runs.map(r => r.t).join(''), lim = v => v == null ? null : Math.min(v, text.length)
  return { text, runs, spots, a: a == null || b == null ? null : Math.min(lim(a), lim(b)), b: a == null || b == null ? null : Math.max(lim(a), lim(b)) }
}
export function rangeIn(root, a, b) {
  const { spots } = readDOM(root), r = document.createRange()
  const at = (o, end) => {
    const s = spots.filter(x => x.e != null && x.s <= o && o <= x.e), t = end ? s[0] : s.at(-1)
    if (t) return [t.node, o - t.s]
    const k = spots.find(x => x.e == null && x.s === o)
    return k ? [k.node, k.i] : [root, root.childNodes.length]
  }
  r.setStart(...at(a, a === b)); r.setEnd(...at(b, true))
  return r
}
