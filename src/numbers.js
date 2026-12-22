// Numreringen: Fråga 1, 2, 3 … löpande genom hela quizet, oavsett rundor.
// Numret sparas inte i databasen, det räknas alltid ut från ordningen. Då blir det samma i
// presentationen, på storbilden, i mobilerna och i rättningen, även när en slajd flyttas.
//
// En fråga som inte ligger under en rundstart är sin egen runda. I databasen heter den rundan
// "Fråga 7" och har en enda fråga. Det är så vi känner igen den.
import { sb } from './supabase.js'

export const stripNo = s => String(s ?? '').replace(/^Fråga \d+ · /, '')
export const soloTitle = n => `Fråga ${n}`
export const isSolo = (title, count) => count === 1 && /^Fråga \d+$/.test(title)

// Sätt nr på varje fråga, och solo + name på varje runda. Svarar med frågorna i quizets ordning.
export function numberQuestions(rounds, questions) {
  const out = []
  for (const r of [...rounds].sort((a, b) => a.position - b.position)) {
    const qs = questions.filter(q => q.round_id === r.id).sort((a, b) => a.position - b.position)
    qs.forEach(q => { q.nr = out.push(q) })
    r.solo = isSolo(r.title, qs.length)
    r.name = r.solo ? soloTitle(qs[0].nr) : r.title
  }
  return out
}

// Vilken fråga varje slajd hör ihop med: { slajdens id: frågans nummer }.
// En rundstart hör till rundans första fråga, och en vanlig slajd till frågan närmast före.
export function slideNumbers(deck) {
  const map = {}
  let n = 0, at = 0
  for (const s of deck?.slides || []) {
    if (s.kind === 'round') at = n + 1
    if (s.kind === 'question') at = ++n
    map[s.id] = at
  }
  return map
}

// Frågan som avslöjas just nu. Två frågor kan ha samma text ("Vilken låt?"), så vi går på id i första hand.
export async function revealedQuestion(quizId) {
  const { data } = await sb.from('quizzes').select('display').eq('id', quizId).maybeSingle()
  return data?.display?.mode === 'reveal' ? data.display.question : null
}
export const findRevealed = (list, d) => list.find(q => q.id === d.qid && q.label === d.label) || list.find(q => q.label === d.label) || list.find(q => q.id === d.qid)
