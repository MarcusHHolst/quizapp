// Appens rättningsförslag. Tål stavfel, men värdarna har alltid sista ordet.

import { isTrap, trapPts } from './trap.js'
import { isMulti, multiSuggest, listTxt } from './mc.js'

// Gör om till små bokstäver utan accenter, skiljetecken och inledande "the"
export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^the /, '')
}

// Hur många bokstäver som måste ändras för att gå från a till b
export function lev(a, b) {
  let p = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const c = [i]
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    p = c
  }
  return p[b.length]
}

// Facit för ett fritextfält är en text, eller en lista när flera svar godkänns: ["Game of Thrones", "GOT"].
// Det första är huvudsvaret, som visas på storbilden och i mobilerna. Alla ger samma poäng.
export const altsOf = f => Array.isArray(f) ? f : [f]
export const mainOf = f => altsOf(f)[0]
// Så som värdarna ser det: "Game of Thrones (eller GOT)"
export const facitAll = f => { const [m, ...a] = altsOf(f); return a.length ? `${m} (eller ${a.join(', ')})` : String(m ?? '') }
// "X feat. Y", "X & Y", "Game of Thrones (GOT)": svar som är skrivna i samma ruta
const JOINED = /\s*[,&/+()]\s*|\s+(?:feat\.?|ft\.?|featuring|och|and|med|with|x)\s+/i
function closeAny(answer, list) {
  const one = x => {
    let hit = { ok: false, exact: false }
    list.forEach((f, i) => {
      const r = close(x, f)
      // Korta extrasvar, som GOT, måste stämma helt. Annars skulle GOD också bli rätt.
      if (r.ok && (r.exact || !i || norm(f).length > 3) && !hit.exact) hit = r
    })
    return hit
  }
  const whole = one(answer)
  if (whole.ok) return whole
  // Flera av svaren i samma ruta är också rätt, men då måste varje del stämma så att det inte går att gissa brett
  const parts = String(answer || '').split(JOINED).filter(x => x && x.trim())
  if (parts.length < 2) return whole
  const all = parts.map(one)
  return { ok: all.every(r => r.ok), exact: all.every(r => r.exact) }
}

// Ungefär ett stavfel per fem bokstäver räknas som rätt
export function close(answer, facit) {
  if (Array.isArray(facit)) return closeAny(answer, facit)
  const a = norm(answer), b = norm(facit)
  if (!a || !b) return { ok: false, exact: false }
  const d = lev(a, b)
  return { ok: d <= Math.max(1, Math.floor(b.length / 5)), exact: d === 0 }
}

// Segment: para ihop lagets rader med facits rader. Med valfri ordning letar appen upp
// den ihopparning som ger flest rätt (alla kombinationer prövas, högst 10 rader).
// Svarar med en rad per lagets rad: { to: facitrad, cells: [{ ok, exact }] }
export function segMatch(q, final, facit) {
  const { cols, rows, any } = q.layout, nc = cols.length
  const cell = (r, fr) => cols.map((_, j) => close(final?.[r * nc + j], facit?.[fr * nc + j]))
  if (!any) return Array.from({ length: rows }, (_, r) => ({ to: r, cells: cell(r, r) }))
  const score = Array.from({ length: rows }, (_, r) => Array.from({ length: rows }, (_, f) => cell(r, f).reduce((a, c) => a + (c.ok ? 10 : 0) + (c.exact ? 1 : 0), 0)))
  // best[mask] = högsta poäng när lagets första rader är parade med facitraderna i mask
  const N = 1 << rows, best = new Array(N).fill(-1), from = new Array(N).fill(-1)
  best[0] = 0
  for (let m = 0; m < N; m++) {
    if (best[m] < 0) continue
    let r = 0; for (let x = m; x; x &= x - 1) r++
    if (r >= rows) continue
    for (let f = 0; f < rows; f++) if (!(m & (1 << f))) {
      const n = m | (1 << f), v = best[m] + score[r][f]
      if (v > best[n]) { best[n] = v; from[n] = f }
    }
  }
  const to = new Array(rows); let m = N - 1
  for (let r = rows - 1; r >= 0; r--) { const f = from[m]; to[r] = f; m &= ~(1 << f) }
  return to.map((f, r) => ({ to: f, cells: cell(r, f) }))
}

// Kasta in: para ihop lagets förslag med facit. Varje rätt svar i facit kan bara tas en gång,
// och varje förslag räknas bara en gång. Exakta träffar paras först, sedan stavfel.
// Svarar { hits: för varje facit-rad indexet på lagets förslag (eller -1), of: för varje förslag facit-raden (eller -1), typo: [index] }
export function brainMatch(final, facit) {
  const T = (final || []).map(String), F = (facit || []).map(String)
  const hits = F.map(() => -1), of = T.map(() => -1)
  const ok = T.map(t => F.map(f => close(t, f)))
  // Alla par som räknas som rätt, med avståndet, så att de närmaste paras först
  const pairs = []
  T.forEach((t, i) => F.forEach((f, j) => { if (ok[i][j].ok) pairs.push([ok[i][j].exact ? 0 : 1 + lev(norm(t), norm(f)) / Math.max(1, norm(f).length), i, j]) }))
  pairs.sort((a, b) => a[0] - b[0])
  for (const [, i, j] of pairs) if (of[i] < 0 && hits[j] < 0) { of[i] = j; hits[j] = i }
  // Försök flytta en tidigare ihopparning om det ger fler träffar (sällsynt, men rättvist)
  const tryAug = (i, seen) => {
    for (let j = 0; j < F.length; j++) if (ok[i][j].ok && !seen[j]) {
      seen[j] = true
      if (hits[j] < 0 || tryAug(hits[j], seen)) { hits[j] = i; of[i] = j; return true }
    }
    return false
  }
  T.forEach((_, i) => { if (of[i] < 0) tryAug(i, []) })
  return { hits, of, typo: T.map((_, i) => i).filter(i => of[i] >= 0 && !ok[i][of[i]].exact) }
}
export const brainBonus = layout => Number(layout?.brain?.bonus) || 0
// Högsta poäng på en fråga
export const maxPoints = (q, facit) => isMulti(q) ? (facit || []).length || 1 : isBuzz(q) ? 10 : isTrap(q) ? q.layout.trap.n : isBrain(q) ? (facit || []).length + brainBonus(q.layout) : q.kind === 'text' && !isPin(q) && !isSld(q) ? (q.fields || []).length || 1 : 1

// Förslag för ett lags slutliga svar: { points, note }
export function suggest(q, final, facit) {
  if (final == null) return { points: 0, note: 'Blankt' }
  if (isMulti(q)) return multiSuggest(q, [final].flat(), facit)
  if (q.kind === 'mc') return { points: final === facit ? 1 : 0, note: '' }
  if (isBuzz(q)) {
    // Snabbhetsfrågan: rätt/fel kommer från spaken (se buzzSuggest i buzz.js). Här bara texten mot facit.
    const ok = q.layout.buzz.mode === 'write' && close(final[0], facit?.[0]).ok
    return { points: ok ? Number(q.layout.buzz.pts) || 1 : 0, note: '' }
  }
  if (isTrap(q)) {
    // Trappan: poängen för ledtråden som visades när laget låste. Fel ger noll.
    const r = close(final[0], facit?.[0]), step = Number(final[1]) || 1
    return { points: r.ok ? trapPts(q.layout.trap.n, step) : 0, note: `Låst på ledtråd ${step}, värd ${trapPts(q.layout.trap.n, step)} p${r.ok && !r.exact ? ` · Stavfel godkänt: ${final[0]}` : ''}` }
  }
  if (isBrain(q)) {
    // Kasta in: en poäng per träff, aldrig minus. Alla rätt ger jackpot-bonusen.
    const list = final.filter(x => String(x).trim()), m = brainMatch(list, facit), n = m.hits.filter(i => i >= 0).length
    const jackpot = n > 0 && n === (facit || []).length, bonus = jackpot ? brainBonus(q.layout) : 0
    const typos = m.typo.map(i => list[i])
    return { points: n + bonus, note: [`${n} av ${(facit || []).length} rätt`, jackpot ? `🎉 Jackpot${bonus ? ` +${fx(bonus)}` : ''}` : '', typos.length ? `Stavfel godkänt: ${typos.join(', ')}` : ''].filter(Boolean).join(' · '), brain: m, list, jackpot }
  }
  if (isPin(q)) {
    // Fäst svar: inom den gröna ringen full poäng, inom den gula halv
    const d = pinDist(q.layout, final, facit), [, , g, y] = (facit || []).map(Number)
    if (d == null) return { points: 0, note: 'Blankt' }
    return { points: d <= g ? 1 : d <= y ? 0.5 : 0, note: `${String(Math.round(d * 10) / 10).replace('.', ',')} % av bildens bredd ifrån` }
  }
  if (isSld(q)) {
    // Reglage: inom grönt spann full poäng, inom gult halv
    const v = Number(final[0]), [f, g, y] = (facit || []).map(Number), d = Math.abs(v - f)
    if (!Number.isFinite(v) || !Number.isFinite(f)) return { points: 0, note: 'Blankt' }
    return { points: d <= g ? 1 : d <= y ? 0.5 : 0, note: d ? `${sldFmt(q.layout, d, true)} ifrån` : '' }
  }
  if (isOrd(q)) {
    // Ordning: 1 p per sak på rätt plats, eller allt eller inget
    const n = q.fields.length, right = q.fields.filter((_, i) => norm(final[i]) && norm(final[i]) === norm(facit?.[i])).length
    return { points: right === n ? n : q.layout.all ? 0 : right, note: right === n ? '' : `${right} av ${n} på rätt plats${q.layout.all && right ? ' (hela ordningen måste vara rätt)' : ''}` }
  }
  if (isPair(q)) {
    // Para ihop: 1 p per rätt linje, eller allt eller inget. Sakerna väljs ur en lista, så stavfel finns inte.
    const n = q.fields.length, right = q.fields.filter((_, i) => final[i] && final[i] === facit?.[i]).length
    return { points: right === n ? n : q.layout.all ? 0 : right, note: right === n ? '' : `${right} av ${n} rätt${q.layout.all && right ? ' (allt måste vara rätt)' : ''}` }
  }
  if (isSeg(q)) {
    const rows = segMatch(q, final, facit), nc = q.layout.cols.length
    let points = 0; const typos = []
    rows.forEach((row, r) => row.cells.forEach((c, j) => { if (c.ok) { points++; if (!c.exact) typos.push(final[r * nc + j]) } }))
    return { points, note: typos.length ? `Stavfel godkänt: ${typos.join(', ')}` : '', rows }
  }
  let points = 0
  const typos = []
  q.fields.forEach((f, k) => {
    const r = close(final[k], facit?.[k])
    if (r.ok) { points++; if (!r.exact) typos.push(final[k]) }
  })
  return { points, note: typos.length ? `Stavfel godkänt: ${typos.join(', ')}` : '' }
}

// 1.5 -> "1½"
// Halvor skrivs ½, och minus (bara Satsa ger minuspoäng) med ett riktigt minustecken
export const fx = x => x < 0 ? '−' + fx(-x) : (x % 1 ? (Math.floor(x) || '') + '½' : String(x))

// Visa ett slutligt svar som text
export function show(q, final) {
  if (final == null) return 'Blankt'
  if (q.kind === 'mc') return listTxt(final)
  if (q.layout) return linesTxt(q.layout, final, '  ')
  return q.fields.map((f, k) => `${f}: ${final[k] || '–'}`).join(' · ')
}

// Segment: en textrad per rad i rutnätet, t.ex. "ABBA – Waterloo"
export const segLines = (layout, vals) => Array.from({ length: layout.rows }, (_, r) =>
  layout.cols.map((_, j) => mainOf(vals?.[r * layout.cols.length + j]) || '–').join(' – '))

// Frågor med rutnät (segment) eller sortering (ordning). Båda sparas som fritext med layout.
export const isSeg = q => !!q?.layout?.cols
export const isOrd = q => !!q?.layout?.order
export const isSld = q => !!q?.layout?.slider
export const isPin = q => !!q?.layout?.pin
export const isBrain = q => !!q?.layout?.brain
export const isBuzz = q => !!q?.layout?.buzz
export const isPair = q => !!q?.layout?.pair
// Fäst svar: avståndet mellan nålen och rätt punkt, i procent av bildens bredd
export function pinDist(layout, vals, facit) {
  const x = Number(vals?.[0]), y = Number(vals?.[1]), fx = Number(facit?.[0]), fy = Number(facit?.[1])
  if (![x, y, fx, fy].every(Number.isFinite)) return null
  return Math.hypot(x - fx, (y - fy) * (layout?.pin?.ar || 1))
}
// Ett tal på reglaget, med decimalkomma och enhet: 1984, 2,5 km
export const sldFmt = (layout, v, noUnit) => v == null || v === '' || !Number.isFinite(Number(v)) ? '–'
  : String(Math.round(Number(v) * 1e6) / 1e6).replace('.', ',') + (!noUnit && layout?.slider?.unit ? ' ' + layout.slider.unit : '')
// En textrad per rad (segment) eller per sak i ordningen
export const lines = (layout, vals) => layout?.pair ? layout.pair.left.map((l, i) => `${l} → ${vals?.[i] || '–'}`) : layout?.buzz || layout?.trap ? [String(mainOf(vals?.[0]) || '').trim() || '–'] : layout?.brain ? (vals || []).filter(v => String(v).trim()) : layout?.pin ? [vals?.length ? '📍 Nål på bilden' : '–'] : layout?.slider ? [sldFmt(layout, vals?.[0])] : layout?.order ? (vals || []).map(v => v || '–') : segLines(layout, vals)
// Samma som text: numrerade rader, men reglagets tal utan nummer
export const linesTxt = (layout, vals, sep = '\n') => layout?.buzz || layout?.trap ? lines(layout, vals)[0] : layout?.pin ? lines(layout, vals)[0] : layout?.slider ? sldFmt(layout, vals?.[0]) : lines(layout, vals).map((l, i) => `${i + 1}. ${l}`).join(sep)
