// Satsa: laget ser bara kategorin och satsar poäng innan frågan visas. Reglerna finns också i databasen (044_satsa.sql).
// Satsa är ett tillägg på en vanlig fråga (skriv svar eller flerval): q.bet = { cat, max, shown? }.
// Tills värdarna trycker "Visa frågan" kan mobilerna inte läsa själva frågan, bara kategorin och taket.
import { esc } from './ui.js'
import { sb } from './supabase.js'

export const BET_MAX = 10, BET_START = 5
export const canBet = kind => ['text', 'mc', 'tf'].includes(kind)
// Lagen satsar just nu: frågan är inte visad än
export const isBetting = q => !!q?.bet && !q.bet.shown

// Lagets insats av rösterna. Flest röster vinner, vid lika gäller kaptenens röst, sedan styrmannens, sedan den som lades först.
// votes: [{ member_id, stake, voted_at }]. Svarar { stake: null } när ingen har röstat.
export function betTally(votes, captain, mate) {
  const c = {}
  for (const v of votes) { const x = c[v.stake] ??= { stake: v.stake, n: 0, first: v.voted_at }; x.n++; if (v.voted_at < x.first) x.first = v.voted_at }
  const max = Math.max(0, ...Object.values(c).map(x => x.n))
  const tied = Object.values(c).filter(x => x.n === max).sort((a, b) => a.first < b.first ? -1 : 1).map(x => x.stake)
  if (tied.length < 2) return { stake: tied[0] ?? null, tied: [] }
  const by = [captain, mate].map(id => votes.find(v => v.member_id === id && tied.includes(v.stake))).find(Boolean)
  return { stake: by ? by.stake : tied[0], tied, by: by?.member_id || null }
}

// Vad insatsen gör med poängen: helt rätt ger insatsen, noll drar av den, halvt rätt gör varken eller
export const betDelta = (stake, points, full) => !stake || points == null ? 0 : points <= 0 ? -stake : points >= full ? stake : 0
export const stakeTxt = n => n ? `Satsade ${n} p` : 'Avstod'

// Frågor i öppna rundor som lagen satsar på just nu, med kategori och tak men utan själva frågan
export async function fetchBets(quizId) {
  const { data, error } = await sb.rpc('quiz_bets', { p_quiz: quizId })
  return error ? null : data || []
}

// Slajden medan lagen satsar, likadan som databasen skickar till storbilden: numret, kategorin och bakgrunden
export function betSlide(s, bet) {
  const items = (s.items || []).filter(it => it.bind === 'nr' || it.bind === 'label').map(({ runs, ...it }) => it.bind === 'label' ? { ...it, text: bet.cat } : it)
  const { anim, ...rest } = s
  return { ...rest, items }
}

// ---------- I mobilen ----------
export const betCardHTML = (q, top) => `
  <div class="card betwait" id="c-${q.id}">${top}
    <p class="mut segnote">Hur säkra är ni på kategorin? Rätt svar ger insatsen extra, fel eller blankt drar av den. Avstår ni gäller frågans vanliga poäng.</p>
    <div class="betpick" id="o-${q.id}"></div>
    <div class="qfoot"><p class="st" id="s-${q.id}"></p><div class="row" id="b-${q.id}"></div></div></div>`
// o: { votes, mine, locked, lead, nameOf }  locked = kaptenens insats, lead = det laget landar på just nu
export const betPickHTML = (q, o) => Array.from({ length: q.bet.max + 1 }, (_, n) => {
  const who = o.votes.filter(v => v.stake === n).map(v => esc(o.nameOf(v.member_id))), sel = o.locked == null ? o.mine === n : o.locked === n
  return `<button class="opt${n ? '' : ' none'}${sel ? ' sel' : ''}${o.lead === n ? ' lead' : ''}" data-act="bet" data-q="${q.id}" data-n="${n}" aria-pressed="${sel}" ${o.locked == null ? '' : 'disabled'}>${n ? `<b>${n}</b>` : '<b>Avstå</b>'}${who.length ? `<span>${who.join(', ')}</span>` : ''}</button>`
}).join('')
export const EMPTY_BET = 'Alla i laget väljer varsin insats. Majoriteten vinner.'

// ---------- Avslöjandet på storbilden ----------
// Först insatserna, sedan facit, sist hur det gick för varje lag.
// o: { title, facit, answer(rad), full, fx, name(rad) }
export function betReveal(d, o) {
  const N = d.rows.length, t1 = i => 0.4 + i * 0.4, tf = 0.4 + N * 0.4 + 1, t2 = i => tf + 1.2 + i * 0.9
  return `<div class="betrev"><p class="sub">${esc(o.title)}</p><p class="betcat">${esc(d.bet.cat)}</p>
    <div class="betfacit" style="animation-delay:${tf}s">${o.facit}</div>
    ${d.rows.map((r, i) => { const p = r.points == null ? null : Number(r.points), x = betDelta(r.stake, p, o.full), sum = p == null ? null : p + x
      const cls = p == null ? '' : p >= o.full ? 'right' : p > 0 ? 'half' : 'wrong'
      return `<div class="ra bet" style="animation-delay:${t1(i)}s"><i class="betbg ${cls}${x < 0 ? ' minus' : ''}" style="animation-delay:${t2(i)}s"></i><b>${o.name(r)}</b>
        <span><em>${stakeTxt(r.stake)}</em><span class="betans" style="animation-delay:${t2(i)}s">${o.answer(r)}</span></span>
        <b class="betsum" style="animation-delay:${t2(i)}s">${sum == null ? '' : `${sum > 0 ? '+' : ''}${o.fx(sum)} p`}</b></div>` }).join('')}</div>`
}
