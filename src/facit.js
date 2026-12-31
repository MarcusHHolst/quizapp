// Facit del för del: vilka rutor, rader eller förslag i ett svar som är rätt, halvt rätt eller fel.
// Samma uträkning används i värdarnas rättning och i lagens mobiler, så att alla ser samma sak.
import { esc } from './ui.js'
import { pinBoardHTML } from './qcards.js'
import { close, mainOf, norm, lev, segMatch, brainMatch, brainBonus, fx, linesTxt, isSeg, isOrd, isSld, isPin, isBrain, isBuzz, isPair } from './grade.js'

import { isTrap, trapFull } from './trap.js'
import { leftPic, leftText, rightPic, rightText } from './pair.js'
import { isMulti, multiFull, hasPics, chipsHTML, thumb, optText, autoName, listTxt } from './mc.js'

const filled = list => (list || []).filter(x => String(x).trim())
// Frågor där svaret har flera delar som kan vara rätt var för sig
export const hasParts = q => q.kind === 'text' && (isSeg(q) || isOrd(q) || isPair(q) || isBrain(q) || (!q.layout && (q.fields || []).length > 1))
// Hela ordningen (eller alla par) måste vara rätt: raderna visas i färg, men ger inga egna poäng
export const isAllOrd = q => (isOrd(q) || isPair(q)) && !!q.layout.all

// Appens egen bedömning per del: 1 = rätt, 0 = fel
export function autoMarks(q, final, facit) {
  const f = final || []
  if (isSeg(q)) return segMatch(q, f, facit).flatMap(r => r.cells.map(c => c.ok ? 1 : 0))
  if (isOrd(q)) return q.fields.map((_, i) => norm(f[i]) && norm(f[i]) === norm(facit?.[i]) ? 1 : 0)
  if (isPair(q)) return q.fields.map((_, i) => f[i] && f[i] === facit?.[i] ? 1 : 0)
  if (isBrain(q)) return brainMatch(filled(f), facit).of.map(j => j >= 0 ? 1 : 0)
  return q.fields.map((_, i) => close(f[i], facit?.[i]).ok ? 1 : 0)
}
// Värdarnas bedömning om den finns, annars appens
export function marksOf(q, final, facit, saved) {
  const auto = autoMarks(q, final, facit)
  return Array.isArray(saved) && saved.length === auto.length ? saved.map(Number) : auto
}
// Poängen som delarna ger tillsammans. I Kasta in tillkommer jackpot-bonusen när allt är helt rätt.
export function marksPoints(q, facit, marks) {
  const sum = marks.reduce((a, b) => a + b, 0)
  if (isBrain(q)) { const N = (facit || []).length; return Math.min(N, sum) + (N && marks.filter(m => m === 1).length >= N ? brainBonus(q.layout) : 0) }
  if (isAllOrd(q)) return marks.every(m => m === 1) ? marks.length : 0
  return sum
}
// Klick i rättningen: rätt -> halvt rätt -> fel -> rätt
export const nextMark = m => m === 1 ? 0.5 : m === 0.5 ? 0 : 1
export const markCls = m => m === 1 ? 'ok' : m === 0.5 ? 'halv' : 'no'
export const markSign = m => m === 1 ? '✓' : m === 0.5 ? '½' : '✗'
export const markWord = m => m === 1 ? 'rätt' : m === 0.5 ? 'halvt rätt' : 'fel'

// Kasta in: svaren i facit som laget inte hittade. Har värdarna godkänt ett förslag som appen
// missade räknas facit-raden som ligger närmast i stavning som hittad.
export function brainMissing(list, facit, marks) {
  const m = brainMatch(list, facit), found = new Set()
  m.of.forEach((j, i) => { if (j >= 0 && marks[i] > 0) found.add(j) })
  list.forEach((t, i) => {
    if (m.of[i] >= 0 || !(marks[i] > 0)) return
    const a = norm(t)
    const near = facit.map((f, j) => { const b = norm(f); return [a && b && (b.includes(a) || a.includes(b)) ? 0 : lev(a, b) / Math.max(1, a.length, b.length), j] }).filter(([d, j]) => d <= 0.6 && !found.has(j)).sort((a, b) => a[0] - b[0])[0]
    if (near) found.add(near[1])
  })
  return facit.filter((_, j) => !found.has(j))
}

// Högsta poäng när svaret ska få sin färg (jackpot-bonusen räknas inte in). I Trappan beror den på när laget låste.
export const fullPoints = (d, final) => isTrap(d) ? trapFull(d, final) : isMulti(d) ? multiFull(d) : isBuzz(d) ? Number(d.layout.buzz.pts) || 1 : isBrain(d) ? (d.facit || []).length || 1 : d.kind === 'mc' || isPin(d) || isSld(d) ? 1 : (d.fields || []).length || 1

// ---------- I mobilen ----------
// Grönt = rätt, orange = halvt rätt, rött = fel, grått = blankt (och missar i Kasta in). Tecknet säger samma sak som färgen.
const badge = (m, o) => m == null ? '' : `<i class="pm ${o.blank || o.miss ? 'miss' : markCls(m)}" role="img" aria-label="${o.blank ? 'blankt' : markWord(m)}">${o.blank ? '–' : markSign(m)}</i>`
const part = (m, text, o = {}) => `<li class="fp ${m == null ? '' : o.blank || o.miss ? 'miss' : markCls(m)}">${o.nr ? `<span class="fpn">${o.nr}</span>` : ''}${badge(m, o)}${o.pic || ''}<span class="fpt">${o.head ? `<small>${esc(o.head)}</small>` : ''}${esc(text)}${o.right ? `<small class="fpr">${esc(o.right)}</small>` : ''}</span></li>`

// Lagets svar del för del. d: frågan med facit, final: lagets svar, pts: poängen (null = inte rättat än),
// saved: värdarnas bedömning per del. small = utan bilden på Fäst svar (kortet i listan).
export function answerHTML(d, final, pts, saved, small) {
  const facit = d.facit || [], graded = pts != null, full = fullPoints(d, final)
  const one = !graded ? null : pts >= full ? 1 : pts > 0 ? 0.5 : 0
  const list = Array.isArray(final) ? final : [], blank = Array.isArray(final) ? !filled(final).length : final == null || final === ''
  // En tom ruta: blank bara så länge värdarna inte har gett poäng för den
  const cell = (m, v, o = {}) => { const t = String(v || '').trim(); return part(m, t || (m === 0 ? 'Blankt' : '–'), { ...o, blank: !t && m === 0 }) }
  const ul = (items, cls = '') => `<ul class="fparts ${cls}">${items}</ul>`
  const right = (title, text) => `<p class="rl">${title}</p><div class="rfacit">${esc(text)}</div>`
  const shout = isBuzz(d) && d.layout.buzz.mode !== 'write'

  if (hasParts(d) && !blank) {
    const marks = marksOf(d, final, facit, saved), at = k => graded ? marks[k] : null
    // Har värdarna gett en annan summa än delarna ger tillsammans säger vi det rakt ut
    const note = !graded || marksPoints(d, facit, marks) === pts ? '' : `<p class="fpnote">Värdarna har justerat poängen till ${fx(pts)} p.</p>`
    let body
    if (isSeg(d)) {
      const { cols, any } = d.layout, nc = cols.length, rows = segMatch(d, final, facit)
      body = `<div class="fseg c${nc}">${rows.map((row, r) => {
        // Med valfri ordning går det bara att säga vad som var rätt om någon ruta på raden stämmer
        const known = !any || cols.some((_, j) => marks[r * nc + j] > 0)
        return `<div class="fsrow"><span class="fpn">${r + 1}</span>${ul(cols.map((c, j) => { const k = r * nc + j
          return cell(at(k), list[k], { right: graded && marks[k] < 1 && known ? `Rätt: ${mainOf(facit[row.to * nc + j]) || '–'}` : '' }) }).join(''))}</div>` }).join('')}</div>`
      if (any && marks.some(m => m < 1)) body += right('Rätt svar', linesTxt(d.layout, facit))
    } else if (isOrd(d)) {
      body = ul(list.map((t, i) => { const p = facit.findIndex(f => norm(f) === norm(t)) + 1
        return part(at(i), t || '–', { nr: i + 1, right: graded && marks[i] < 1 && p && p !== i + 1 ? `Rätt plats: ${p}` : '' }) }).join(''))
      if (isAllOrd(d) && pts === 0 && marks.some(m => m < 1)) body += '<p class="fpnote">Hela ordningen måste vara rätt för att ge poäng.</p>'
      if (marks.some(m => m < 1)) body += right('Rätt ordning', linesTxt(d.layout, facit))
    } else if (isPair(d)) {
      // En rad per sak till vänster: vad laget kopplade den till, och vad som var rätt
      body = ul(d.fields.map((_, i) => { const v = list[i], wrong = graded && marks[i] < 1, blank = !v && at(i) === 0
        return `<li class="fp ${at(i) == null ? '' : blank ? 'miss' : markCls(at(i))}">${badge(at(i), { blank })}${leftPic(d, i)}<span class="fpt">${leftText(d, i) ? `<small>${esc(leftText(d, i))}</small>` : ''}${v ? rightPic(d, v) + esc(rightText(d, v)) : 'Ingen linje'}${
          wrong ? `<small class="fpr">Rätt: ${rightPic(d, facit[i])}${esc(rightText(d, facit[i]))}</small>` : ''}</span></li>` }).join(''))
      if (isAllOrd(d) && pts === 0 && marks.some(m => m === 1)) body += '<p class="fpnote">Allt måste vara rätt för att ge poäng.</p>'
    } else if (isBrain(d)) {
      const given = filled(list), miss = brainMissing(given, facit, marks)
      body = ul(given.map((t, i) => part(at(i), t, { miss: graded && marks[i] === 0 })).join(''), 'wrap')
      if (miss.length) body += right('Det här hittade ni inte', miss.join(', '))
    } else {
      body = ul(d.fields.map((f, i) => cell(at(i), list[i], { head: f, right: graded && marks[i] < 1 ? `Rätt: ${mainOf(facit[i]) || '–'}` : '' })).join(''))
    }
    return `<p class="rl">Ert svar</p>${body}${note}`
  }

  // Flera rätt: varje alternativ laget valde, och de rätta som de missade
  if (isMulti(d) && !blank) {
    const all = d.layout.mc.all, missed = facit.filter(o => !list.includes(o)), sum = list.filter(o => facit.includes(o)).length
    const auto = all ? (!missed.length && sum === list.length ? facit.length : 0) : sum
    const name = o => optText(d, o) || autoName(d.options.indexOf(o))
    return `<p class="rl">Ert svar</p>${ul(list.map(o => part(graded ? (facit.includes(o) ? 1 : 0) : null, name(o), { pic: thumb(d, o) })).join(''))}${
      graded && missed.length ? `<p class="rl">${sum ? 'De här var också rätt' : 'Rätt svar'}</p>${chipsHTML(d, missed)}` : ''}${
      graded && pts !== auto ? `<p class="fpnote">Värdarna har justerat poängen till ${fx(pts)} p.</p>` : all && graded && !pts && sum ? '<p class="fpnote">Allt måste vara rätt för att ge poäng.</p>' : ''}`
  }

  // Ett enda svar: flerval, sant/falskt, vanlig fritext, reglage, nål och snabbhet
  const text = shout ? '🗣️ Ropades ut' : blank ? 'Blankt' : isPin(d) ? '📍 Er nål' : d.kind === 'mc' ? optText(d, final) || final : d.layout ? linesTxt(d.layout, final) : filled(list).join(' · ')
  const facitTxt = d.kind === 'mc' ? listTxt(d.facit) : d.layout ? (isBrain(d) ? facit.join(', ') : linesTxt(d.layout, facit)) : (d.fields || []).length > 1 ? d.fields.map((f, i) => `${f}: ${mainOf(facit[i])}`).join('\n') : facit.map(mainOf).join(' · ')
  const pin = isPin(d) && !small ? pinBoardHTML(d.layout, facit, blank ? [] : [{ label: 'Ert svar', x: list[0], y: list[1], cls: one === 1 ? 'right' : one ? 'half' : one === 0 ? 'wrong' : '' }]) : ''
  return `${pin}<p class="rl">Ert svar</p>${ul(part(one, text, { blank: blank && !shout && one === 0, pic: d.kind === 'mc' && !blank ? thumb(d, final) : '' }))}${isPin(d) || !facitTxt || (shout && !facit[0]) ? '' : hasPics(d) ? `<p class="rl">Rätt svar</p>${chipsHTML(d, [d.facit].flat())}` : right(isOrd(d) ? 'Rätt ordning' : 'Rätt svar', facitTxt)}${
    isTrap(d) && !blank ? `<p class="fpnote">Ni låste på ledtråd ${Number(list[1]) || 1}, värd ${trapFull(d, final)} p.</p>` : ''}${
    // Snabbhet, Skriv först: svaret kan vara rätt fast ett annat lag tog poängen på spaken
    isBuzz(d) && !shout && one === 0 && close(list[0], facit[0]).ok ? '<p class="fpnote">Ni skrev rätt, men spaken avgjorde.</p>' : ''}`
}
