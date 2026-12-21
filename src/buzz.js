// Snabbhetsfrågan: spaken som bara kaptenen kan dra i, kön med serverns tider och lagens egna ljud.
// Delas av mobilen, Kör quiz och storbilden.
import { sb } from './supabase.js'
import { close } from './grade.js'

// Spaken och alla drag i quizet: { state: { frågeid: { open_at, rev } }, list: [drag] }
export async function fetchBuzz(quizId) {
  const [s, b] = await Promise.all([
    sb.from('buzz_state').select('question_id, open_at, rev').eq('quiz_id', quizId),
    sb.from('buzzes').select('question_id, team_id, ms, at, result, judged_at').eq('quiz_id', quizId)
  ])
  if (s.error || b.error) return null
  return { state: Object.fromEntries((s.data || []).map(x => [x.question_id, x])), list: b.data || [] }
}

// Lyssna på spaken och dragen. Anropar onChange (högst några gånger i sekunden) när något händer.
export function listenBuzz(quizId, onChange, name = 'spak') {
  let t
  const soon = p => { clearTimeout(t); t = setTimeout(() => onChange(p), 60) }
  return sb.channel(`${name}-${quizId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'buzzes', filter: `quiz_id=eq.${quizId}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'buzz_state', filter: `quiz_id=eq.${quizId}` }, soon)
    .subscribe()
}

// Kön för en fråga, i den ordning dragen kom fram till servern
export const queueOf = (B, qid) => (B?.list || []).filter(x => x.question_id === qid).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.team_id < b.team_id ? -1 : 1)

// Läget för en fråga:
//   open  = spaken är släppt
//   right = draget som fick rätt (frågan är avgjord)
//   turn  = draget som har turen nu (först i kön utan bedömning), eller null
//   last  = senast bedömda draget (för "Fel! Nästa på tur")
export function buzzInfo(B, qid) {
  const queue = queueOf(B, qid), st = B?.state?.[qid]
  const right = queue.find(x => x.result === 'right') || null
  const turn = right ? null : queue.find(x => !x.result) || null
  const judged = queue.filter(x => x.judged_at).sort((a, b) => a.judged_at < b.judged_at ? 1 : -1)
  return { open: !!st?.open_at, openAt: st?.open_at || null, rev: st?.rev || 0, queue, right, turn, last: judged[0] || null }
}

// 842 -> "0,84 s"
export const fmtMs = ms => ms == null ? '' : `${(Math.round(Number(ms) / 10) / 100).toFixed(2).replace('.', ',')} s`

// Rättningsförslag för ett lag: poängen om laget fick Rätt, annars noll
export function buzzSuggest(q, B, teamId) {
  const me = queueOf(B, q.id).find(x => x.team_id === teamId)
  const pts = Number(q.layout?.buzz?.pts) || 1
  if (me?.result === 'right') return { points: pts, note: 'Rätt på spaken' }
  if (me?.result === 'wrong') return { points: 0, note: 'Fel på spaken' }
  return { points: 0, note: me ? 'Drog men hann inte svara' : 'Drog inte i spaken' }
}

// Skriv först: stämmer lagets låsta svar med facit? (samma stavfelstolerans som rättningen)
export const buzzTextOk = (vals, facit) => close(vals?.[0], facit?.[0]).ok

// Lagens ljud på storbilden, i den ordning lagen gick med i quizet
export const SOUND_NAMES = ['Kanonskott', 'Mistlur', 'Skeppsklocka', 'Båtsmanspipa', 'Gonggong', 'Trumpetstöt', 'Ångvissla', 'Trumma']
