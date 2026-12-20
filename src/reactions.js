// Reaktioner: alla vid borden kan skicka ett hjärta, en tumme upp, ett skratt, eld eller applåder.
// De går direkt via Supabase Realtime till storbilden (inget sparas) och flyter upp längs kanten.
// Varje telefon kan skicka en reaktion varannan sekund, och värdarna kan stänga av dem.
import { sb } from './supabase.js'

export const REACTIONS = [['❤️', 'Hjärta'], ['👍', 'Tumme upp'], ['😂', 'Skratt'], ['🔥', 'Eld'], ['👏', 'Applåd']]
const OK = new Set(REACTIONS.map(r => r[0]))
const COOL = 2000
const chan = quizId => `reaktioner-${quizId}`

// I mobilen: en liten rad med knappar längst ner på skärmen
export function reactionBar(quizId, who) {
  const ch = sb.channel(chan(quizId), { config: { broadcast: { self: false } } })
  ch.subscribe()
  const bar = document.createElement('div'); bar.id = 'reactbar'; bar.hidden = true
  bar.innerHTML = REACTIONS.map(([e, l]) => `<button data-rx="${e}" aria-label="${l}">${e}</button>`).join('')
  document.body.append(bar); document.body.classList.add('hasreact')
  let last = 0
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-rx]'); if (!b) return
    if (Date.now() - last < COOL) return
    last = Date.now()
    ch.send({ type: 'broadcast', event: 'rx', payload: { e: b.dataset.rx, w: who } })
    navigator.vibrate?.(15)
    // Liten bekräftelse: emojin flyger upp ur knappen, och knapparna vilar en stund
    const f = document.createElement('span'); f.className = 'rxpuff'; f.textContent = b.dataset.rx
    b.append(f); setTimeout(() => f.remove(), 900)
    bar.classList.add('cool'); setTimeout(() => bar.classList.remove('cool'), COOL)
  })
  return {
    set(on) { bar.hidden = !on; document.body.classList.toggle('hasreact', !!on) }
  }
}

// På storbilden: emojier som flyter upp längs högerkanten och tonar bort
export function reactionStream(quizId) {
  let on = true
  const box = document.createElement('div'); box.id = 'rxstream'
  document.body.append(box)
  const lastFrom = new Map()
  sb.channel(chan(quizId)).on('broadcast', { event: 'rx' }, ({ payload }) => {
    const e = payload?.e, w = String(payload?.w || '')
    if (!on || !OK.has(e) || document.hidden) return
    // Skydd om någon försöker skicka fler än appen tillåter
    if (Date.now() - (lastFrom.get(w) || 0) < COOL - 300) return
    lastFrom.set(w, Date.now())
    if (box.childElementCount >= 30) return
    const s = document.createElement('span'); s.className = 'rx'; s.textContent = e
    s.style.right = `${1 + Math.random() * 7}vw`
    s.style.setProperty('--sx', `${(Math.random() - 0.5) * 6}vw`)
    s.style.setProperty('--sz', `${3.6 + Math.random() * 1.6}vw`)
    s.style.animationDuration = `${3.6 + Math.random() * 1.4}s`
    box.append(s)
    s.addEventListener('animationend', () => s.remove())
  }).subscribe()
  return { set(v) { on = v !== false; if (!on) box.replaceChildren() } }
}
