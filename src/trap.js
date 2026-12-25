// Trappan: ledtrådarna kommer en i taget och poängen faller för varje steg. Hör ihop med migration 043.
//
// Frågan har layouten { trap: { n, mode } }:
//   n: antal ledtrådar (första ledtråden ger n poäng, den sista 1)
//   mode: 'text' = ledtrådar i text, 'img' = en bild som blir skarpare, 'snd' = en låt som spelas längre
// Facit är [rätt svar, ledtråd 1, ledtråd 2 …]. En ledtråd är { t: text }, { i: bild } eller { s: sekunder }.
// Ledtrådarna ligger bland facit för att lagen inte ska kunna läsa dem i förväg. trap_info i databasen lämnar
// bara ut dem som har visats. Lagets slutliga svar är [svaret, ledtråden det låstes på].
import { sb } from './supabase.js'
import { esc, call } from './ui.js'

export const TRAP_MIN = 2, TRAP_MAX = 6
export const TRAP_SECS = [1, 2, 4, 8, 15, 30]
export const TRAP_MODES = [['text', 'Text', 'En ny ledtråd i text för varje steg'], ['img', 'Bild', 'En suddig bild som blir skarpare'], ['snd', 'Låt', 'En låt som spelas längre för varje steg']]
export const isTrap = q => !!q?.layout?.trap
// Poängen på ett steg (steg 1 är första ledtråden)
export const trapPts = (n, step) => Math.max(1, n - Math.max(1, Number(step) || 1) + 1)
// Så mycket kan laget få med det svar det låste
export const trapFull = (q, final) => trapPts(q.layout.trap.n, Array.isArray(final) ? final[1] : 1)
export const secTxt = s => `${String(s).replace('.', ',')} ${Number(s) === 1 ? 'sekund' : 'sekunder'}`
// Bara riktiga bilder: en https-adress, eller en liten suddig version som ligger i själva texten
const pic = u => /^https:\/\/[^\s"'()<>\\]+$/.test(u || '') || /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(u || '') ? u : ''

// ---------- Frågan i redigeraren ----------
const nr = (x, d) => { const v = Number(String(x ?? '').replace(',', '.')); return String(x ?? '').trim() !== '' && Number.isFinite(v) ? v : d }
export const trapN = q => Math.min(TRAP_MAX, Math.max(TRAP_MIN, Math.round(nr(q.n, 5))))
export const blankTrap = label => ({ kind: 'trap', label, fields: [], options: [], facit: '', answer: '', n: 5, mode: 'text', clues: ['', '', '', '', ''], img: '', ims: [], snd: null, secs: [...TRAP_SECS] })
// Som frågan sparas i quizet. Saknas bilden eller låten blir det inga ledtrådar, och då säger redigeraren till.
export function trapToQuiz(q) {
  const n = trapN(q), mode = TRAP_MODES.some(([m]) => m === q.mode) ? q.mode : 'text', at = f => Array.from({ length: n }, (_, i) => f(i))
  const clues = mode === 'img' ? (q.img ? at(i => ({ i: i === n - 1 ? q.img : q.ims?.[i] || '' })) : [])
    : mode === 'snd' ? (q.snd?.url ? at(i => ({ s: nr(q.secs?.[i], TRAP_SECS[i]) })) : [])
    : at(i => ({ t: String(q.clues?.[i] || '').trim() }))
  return { kind: 'text', label: q.label, fields: ['Svar'], options: [], facit: [String(q.answer || '').trim(), ...clues], layout: { trap: { n, mode } } }
}
export function trapFromQuiz(q, label) {
  const { n, mode } = q.layout.trap, [answer, ...c] = q.facit
  return { ...blankTrap(label), answer: answer || '', n, mode, clues: mode === 'text' ? c.map(x => x.t || '') : ['', '', '', '', ''],
    ...(mode === 'img' ? { img: c.at(-1)?.i || '', ims: c.slice(0, -1).map(x => x.i || '') } : {}), ...(mode === 'snd' ? { secs: TRAP_SECS.map((s, i) => c[i]?.s ?? s) } : {}) }
}
// Vad som saknas innan frågan går att spara
export function trapIssues(q) {
  const { n, mode } = q.layout.trap, [answer, ...c] = q.facit, out = []
  if (mode === 'text') c.forEach((x, i) => { if (!x.t) out.push(`ledtråd ${i + 1} saknas`) })
  else if (!c.length) out.push(mode === 'img' ? 'välj en bild till trappan' : 'välj en låt till trappan')
  else if (mode === 'img' && c.some(x => !pic(x.i))) out.push('de suddiga bilderna är inte klara, välj bilden igen')
  else if (mode === 'snd' && c.some((x, i) => !(x.s >= 0.2 && x.s <= 600) || (i && x.s <= c[i - 1].s))) out.push('låten måste spelas längre för varje steg')
  if (!answer) out.push('rätt svar saknas')
  return n ? out : ['trappan ska ha minst två ledtrådar']
}
// Små suddiga versioner av bilden, en per steg utom det sista. Bara så många bildpunkter som ledtråden ska visa
// finns kvar i filen, så den skarpa bilden går inte att gissa sig till ur en tidigare ledtråd.
export async function blurSteps(url, n) {
  const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error('Bilden gick inte att hämta')
  const bmp = await createImageBitmap(await r.blob()), ar = bmp.height / bmp.width, k = ar > 1 ? 1 / ar : 1
  const draw = (src, w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height); return c }
  return Array.from({ length: n - 1 }, (_, i) => {
    let w = n > 2 ? 5 * 8 ** (i / (n - 2)) : 12, c = bmp, cw = bmp.width
    w *= k
    while (cw / 2 > w) { cw /= 2; c = draw(c, cw, cw * ar) }   // halvera i taget så att färgerna blir ett ärligt medelvärde
    c = draw(c, w, w * ar)
    while (w < 100 * k) { w *= 2; c = draw(c, w, w * ar) }     // och mjukt upp igen, så att det blir suddigt och inte rutigt
    return c.toDataURL('image/jpeg', .7)
  })
}

// ---------- Under kvällen ----------
// Hur långt varje trappa har kommit, ledtrådarna som har visats och lagen som har låst
//   { info: { frågeid: { step, clues } }, locks: [{ question_id, team_id, step }] }, eller null om det inte gick att hämta
export async function fetchTrap(quizId) {
  const [i, l] = await Promise.all([sb.rpc('trap_info', { p_quiz: quizId }), sb.from('trap_locks').select('question_id, team_id, step').eq('quiz_id', quizId)])
  if (i.error || l.error) return null
  return { info: Object.fromEntries((i.data || []).map(x => [x.question_id, x])), locks: l.data || [] }
}
export function listenTrap(quizId, onChange, name = 'trappa') {
  let t
  const soon = () => { clearTimeout(t); t = setTimeout(onChange, 60) }
  return sb.channel(`${name}-${quizId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'trap_state', filter: `quiz_id=eq.${quizId}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'trap_locks', filter: `quiz_id=eq.${quizId}` }, soon)
    .subscribe()
}
export const trapStep = (qid, from, to) => call('trap_step', { p_question: qid, p_from: from, p_to: to })

// Det som behövs för att rita en fråga. flag(lagets id) ger flaggans html.
export function trapView(q, T, flag) {
  const i = T?.info?.[q.id]
  return { ...q.layout.trap, step: i?.step || 0, clues: i?.clues || [], locks: (T?.locks || []).filter(x => x.question_id === q.id), flag }
}
// Samma sak i redigeraren, där alla ledtrådar syns
export const trapDraft = q => { const z = trapToQuiz(q), n = z.layout.trap.n; return { ...z.layout.trap, step: n, clues: z.facit.slice(1), locks: [] } }

// ---------- Så ser trappan ut ----------
const word = { text: 'Ledtråd', img: 'Bild', snd: 'Klipp' }
const clueHTML = (v, c, i) => v.mode === 'img' ? (pic(c?.i) ? `<img src="${pic(c.i)}" alt="" draggable="false">` : '')
  : v.mode === 'snd' ? `<div class="tpsnd"><span aria-hidden="true">🎵</span><b>${esc(secTxt(c?.s ?? ''))}</b></div>` : `<p>${esc(c?.t || '')}</p>`
// På slajden: trappan till vänster med lagens flaggor på steget där de låste, ledtråden till höger
export function trapHTML(v) {
  const now = v.clues[v.step - 1], steps = Array.from({ length: v.n }, (_, i) => i + 1)
  return `<div class="tp ${v.mode}" style="--n:${v.n}"><div class="tpl">${steps.map(s => `<div class="tps${s === v.step ? ' now' : s < v.step ? ' was' : ''}" style="--i:${s - 1}">
      <b>${trapPts(v.n, s)} p</b><span>${v.locks.filter(x => x.step === s).map(x => v.flag?.(x.team_id) || '').join('')}</span></div>`).join('')}</div>
    <div class="tpc">${!v.step ? `<div class="tpw">Första ledtråden<br>kommer strax</div>`
      : v.mode === 'text' ? `<ol>${v.clues.map((c, i) => `<li class="${i === v.step - 1 ? 'now' : ''}"><i>${i + 1}</i>${clueHTML(v, c, i)}</li>`).join('')}</ol>` : clueHTML(v, now, v.step - 1)}</div></div>`
}
// I mobilen: stegen på rad och ledtrådarna under
export function trapCard(v, teams) {
  const n = v.locks.length
  return `<div class="tpm ${v.mode}"><div class="tpr" role="img" aria-label="${v.step ? `Just nu ${trapPts(v.n, v.step)} poäng` : 'Ingen ledtråd än'}">${Array.from({ length: v.n }, (_, i) => `<i class="${i + 1 === v.step ? 'now' : i + 1 < v.step ? 'was' : ''}">${trapPts(v.n, i + 1)}</i>`).join('')}</div>
    ${!v.step ? `<p class="tpw">Första ledtråden kommer strax</p>` : v.mode === 'text' ? `<ol>${v.clues.map((c, i) => `<li class="${i === v.step - 1 ? 'now' : ''}"><i>${i + 1}</i>${clueHTML(v, c, i)}</li>`).reverse().join('')}</ol>`
      : v.mode === 'img' ? `<div class="tpimg">${clueHTML(v, v.clues[v.step - 1])}</div>` : `<p class="tpw">🎵 Lyssna! Klipp ${v.step} av ${v.n}, ${esc(secTxt(v.clues[v.step - 1]?.s ?? ''))}</p>`}
    ${teams && v.step ? `<p class="mut tpn">${n ? `${n} av ${teams} lag har låst` : 'Inget lag har låst än'}</p>` : ''}</div>`
}
// Fyll i trappan i en ritad slajd. Bara det som ändrats ritas om, så att resten av slajden (videor, animationer) står still.
export function fillTrap(root, v) {
  root?.querySelectorAll('.stage:not(.leaving) .st-trap').forEach(el => {
    const html = v ? trapHTML(v) : ''
    if (el.dataset.k === html) return
    el.dataset.k = html; el.innerHTML = html
  })
}
export const trapWord = (mode, step) => `${word[mode] || 'Ledtråd'} ${step}`
