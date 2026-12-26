// Åsikter: en omröstning eller en önskelåda. Var och en svarar för sig i mobilen, anonymt och utan poäng.
//
// På slajden ligger den som en sak med bind 'poll':
//   poll: { k: 'poll', q, a: [{ i, t }], live, link, size }   omröstning med 2 till 8 alternativ, i = alternativets id
//   poll: { k: 'box', q, max, link }                          önskelåda, max = så många förslag var och en får skicka
//     live = false: staplarna visas först när det är stängt     link = svaren blir fält i snurrhjulet som kommer efter
//     size = false: alla fält i hjulet blir lika stora
// Svaren ligger i databasen (048_asikter.sql). Där finns aldrig vem som svarade vad. Läget (st) ser ut så här:
//   { slide, open, mine, people, of, sent, votes: { id: antal } | null, wishes: [{ id, t, n, shown, wheel }] }
// Förslagen syns bara för värdarna tills de trycker Visa.
import { esc } from './ui.js'
import { sb } from './supabase.js'
import { inkOn } from './wheel.js'

export const POLL_MIN = 2, POLL_MAX = 8, WISH_MAX = 5, WISH_LEN = 40, ALT_LEN = 28
export const POLL_Q = { poll: 'Vad ska nästa quiz handla om?', box: 'Vilket tema önskar du dig?' }
const COL = ['#ffcf33', '#2bb5aa', '#fff4e0', '#f5862f', '#6cc8f2', '#ff94ab', '#bba2f7', '#a5d65c']
export const pollColor = i => COL[i % COL.length]
const aid = () => Math.random().toString(36).slice(2, 8)
export const newAlt = () => ({ i: aid(), t: '' })
export const blankPoll = (k = 'poll', q = '') => k === 'box' ? { k, q, max: 3 } : { k: 'poll', q, a: [newAlt(), newAlt(), newAlt()] }

export const pollOf = s => { const p = s?.items?.find(it => it.poll)?.poll; return p && (p.k === 'box' || Array.isArray(p.a)) ? p : null }
export const pollQ = p => String(p.q || '').trim() || POLL_Q[p.k]
export const altName = (p, i) => String(p.a[i]?.t || '').trim() || `Alternativ ${i + 1}`
export const pollName = p => p.k === 'box' ? 'Önskelådan' : 'Omröstningen'
const votesFor = (p, st) => p.a.map(a => Number(st?.votes?.[a.i]) || 0)
// Alternativen med flest röster (flera om det står lika, inga om ingen har röstat)
export function winners(p, st) { const v = votesFor(p, st), m = Math.max(0, ...v); return m ? p.a.map((_, i) => i).filter(i => v[i] === m) : [] }
export const result = (p, st) => { const w = winners(p, st); return !w.length ? 'Inga röster' : w.length > 1 ? 'Delad seger!' : `${altName(p, w[0])} vann!` }

// ---------- Till snurrhjulet ----------
// Fälten som svaren blir, eller null om det är färre än två. w = hur stort fältet är.
export function wheelFields(p, st) {
  const f = p.k === 'box' ? (st?.wishes || []).filter(w => w.wheel).slice(0, 12).map(w => ({ t: w.t, w: 1 }))
    : votesFor(p, st).map((n, i) => ({ t: altName(p, i), c: pollColor(i), w: p.size === false ? 1 : n, n })).filter(x => x.n).map(({ n, ...x }) => x)
  // Förslagen får färg i tur och ordning. Det sista ligger intill det första, så de får inte samma.
  if (p.k === 'box') f.forEach((x, i) => { x.c = pollColor(i === f.length - 1 && f.length > COL.length && f.length % COL.length === 1 ? 3 : i) })
  return f.length > 1 ? f : null
}
// Slajden med åsikterna som fyller hjulet på slajd nummer i: den närmaste före som är ihopkopplad, om inget annat hjul ligger emellan
export function linkedPoll(slides, i) {
  for (let k = i - 1; k >= 0; k--) { if (slides[k].items?.some(it => it.wheel)) return null; if (pollOf(slides[k])?.link) return slides[k] }
  return null
}
// Finns det ett hjul efter slajd nummer i?
export const wheelAfter = (slides, i) => slides.slice(i + 1).some(s => s.items?.some(it => it.wheel))

// ---------- Databasen ----------
export async function fetchPoll(quizId, slide) { const { data, error } = await sb.rpc('poll_info', { p_quiz: quizId, p_slide: slide }); return error ? undefined : data }
export function listenPolls(quizId, onChange, name) {
  let t, row
  const soon = p => { row = p.new || {}; if (t) return; t = setTimeout(() => { t = null; onChange(row) }, 250) }   // många röstar samtidigt: hämta högst fyra gånger i sekunden
  return sb.channel(`${name}-${quizId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'polls', filter: `quiz_id=eq.${quizId}` }, soon).subscribe()
}

// ---------- På slajden ----------
export function pollHTML(p, bg) {
  const ink = inkOn(/^#[0-9a-f]{6}$/i.test(bg || '') ? bg : '#6e0a1d')
  return `<div class="asv" style="color:${ink};--n:${p.a?.length || 1}"><h2>${esc(pollQ(p))}</h2>
    ${p.k === 'box' ? '<ul class="asn"><p>Skriv ditt förslag i mobilen, så kanske det dyker upp här.</p></ul>'
      : `<ol class="asb">${p.a.map((_, i) => `<li><span>${esc(altName(p, i))}</span><div><i style="background:${pollColor(i)};width:0"></i><b></b></div></li>`).join('')}</ol>`}
    <div class="asf"><span>${p.k === 'box' ? 'Skriv i mobilen, helt anonymt' : 'Rösta i mobilen, helt anonymt'}</span><span></span></div></div>`
}
// Fyll i staplarna eller lapparna på en ritad slajd. Bara det som är nytt ändras, så att staplarna växer mjukt.
export function fillPoll(stage, s, st) {
  const p = pollOf(s), el = p && stage?.querySelector('.asv'); if (!el) return
  const [say, count] = el.querySelectorAll('.asf span'), text = (x, t) => { if (x.textContent !== t) x.textContent = t }
  const closed = st && !st.open
  if (p.k === 'box') {
    const on = (st?.wishes || []).filter(w => w.shown !== null).sort((a, b) => (a.shown || 0) - (b.shown || 0)), ul = el.querySelector('.asn'), key = on.map(w => w.id + w.t).join()
    if (ul.dataset.k !== key && (key || ul.dataset.k)) {
      const had = new Set((ul.dataset.ids || '').split(',')), first = ul.dataset.k === undefined
      ul.dataset.k = key; ul.dataset.ids = on.map(w => w.id).join()
      ul.style.setProperty('--f', Math.min(13, 17 / Math.sqrt(on.length || 1) + 1.2).toFixed(2))
      ul.innerHTML = on.length ? on.map((w, i) => `<li class="${first || had.has(w.id) ? '' : 'new'}" style="background:${pollColor(i)};--r:${[-2.5, 1.8, -1, 2.6, -1.7, 1][i % 6]}deg">${esc(w.t)}</li>`).join('') : '<p>Skriv ditt förslag i mobilen, så kanske det dyker upp här.</p>'
      // Många långa förslag: krymp tills alla får plats
      for (let f = parseFloat(ul.style.getPropertyValue('--f')); f > 2.4 && ul.scrollHeight > ul.clientHeight + 1; f *= 0.92) ul.style.setProperty('--f', f.toFixed(2))
    }
    text(say, closed ? 'Tack för alla förslag!' : 'Skriv i mobilen, helt anonymt')
    text(count, st?.sent ? `${st.sent} förslag har kommit in` : '')
    return
  }
  const see = !!st && (closed || p.live !== false), v = votesFor(p, st), max = Math.max(4, ...v), win = closed ? winners(p, st) : []
  el.querySelectorAll('.asb li').forEach((li, i) => {
    li.querySelector('i').style.width = see ? `${v[i] / max * 86}%` : '0'
    text(li.querySelector('b'), see ? String(v[i]) : ''); li.classList.toggle('lose', win.length > 0 && !win.includes(i))
  })
  text(say, closed ? result(p, st) : p.live === false ? 'Rösta i mobilen, helt anonymt. Resultatet visas när det stängs.' : 'Rösta i mobilen, helt anonymt')
  text(count, st ? `${st.people} av ${st.of} har röstat` : '')
}

// ---------- I mobilen ----------
// me: { pick, sent: [texter], busy }. Fältet behåller det man skriver, eftersom kortet bara ritas om när något har hänt.
const ANON = '<p class="mut asa">Du svarar för dig själv, inte för laget. Varken värdarna eller laget ser vem som svarat vad.</p>'
export function pollCard(p, st, me = {}) {
  const calm = (h, t) => `<section class="ascard calm"><h2>${esc(h)}</h2><p class="mut">${esc(t)}</p></section>`
  if (!st) return calm(pollQ(p), 'Det öppnar strax.')
  if (p.k === 'box') {
    if (!st.open) return calm('Tack för alla förslag!', 'Titta på storbilden.')
    const max = Math.min(WISH_MAX, Math.max(1, Number(p.max) || 3)), left = max - st.mine
    return `<section class="ascard"><h2>${esc(pollQ(p))}</h2>
      ${left > 0 ? `<form data-wish><input id="wish" maxlength="${WISH_LEN}" placeholder="Skriv ditt förslag" aria-label="Ditt förslag" autocomplete="off" enterkeyhint="send"><button class="pri">Skicka</button></form>
        <p class="mut">${st.mine ? `Tack! Du kan skicka ${left} till.` : `Du kan skicka ${left}.`}</p>` : '<p><b>Tack! Alla dina förslag är inskickade.</b></p>'}
      ${(me.sent || []).map(t => `<div class="asmine">${esc(t)}</div>`).join('')}${ANON}</section>`
  }
  if (!st.open) { const w = winners(p, st); return calm(result(p, st), w.length > 1 ? w.map(i => altName(p, i)).join(' och ') : 'Tack för att ni röstade.') }
  if (st.mine) return calm('Tack, din röst är räknad!', p.live === false ? 'Resultatet kommer på storbilden.' : 'Följ staplarna på storbilden.')
  return `<section class="ascard"><h2>${esc(pollQ(p))}</h2><div role="radiogroup" aria-label="Alternativ">
      ${p.a.map((a, i) => `<button class="opt${me.pick === a.i ? ' sel' : ''}" role="radio" aria-checked="${me.pick === a.i}" data-alt="${esc(a.i)}">${esc(altName(p, i))}</button>`).join('')}</div>
    <button class="pri" data-vote ${me.pick && !me.busy ? '' : 'disabled'}>Rösta</button>${ANON}</section>`
}

// ---------- I Kör quiz ----------
export function pollPanel(p, st, { wheel, icon }) {
  if (!st) return ''
  const again = st.open ? '' : '<button class="link" data-act="popen">Öppna igen</button>'
  if (p.k !== 'box') {
    const v = votesFor(p, st)
    return `<h3>Omröstningen <small>${st.people} av ${st.of}</small></h3>${st.open && p.live === false ? '<p class="mut">Bara ni ser ställningen tills ni stänger.</p>' : ''}
      <ol class="askv">${p.a.map((_, i) => `<li><i style="background:${pollColor(i)}"></i><span>${esc(altName(p, i))}</span><b>${v[i]}</b></li>`).join('')}</ol>${again}`
  }
  const full = st.wishes.filter(w => w.wheel).length >= 12
  return `<h3>Inkomna förslag <small>${st.wishes.length}</small></h3><p class="mut">Bara ni ser listan. Inget hamnar på storbilden förrän ni trycker Visa.</p>
    <ul class="askw">${st.wishes.map(w => { const on = w.shown != null
      return `<li><span>${esc(w.t)}${w.n > 1 ? ` <small>${w.n} st</small>` : ''}</span>
        ${wheel ? `<button class="kic" data-act="pwheel" data-w="${w.id}" aria-pressed="${w.wheel}" ${!on || (full && !w.wheel) ? 'disabled' : ''} aria-label="${esc(w.t)} med i hjulet" title="Med i hjulet">${icon}</button>` : ''}
        <button class="ksec" data-act="pshow" data-w="${w.id}" aria-pressed="${on}">${on ? 'Visas' : 'Visa'}</button></li>` }).join('')}</ul>${st.wishes.length ? '' : '<p class="mut">Inget har kommit in än.</p>'}${again}`
}
// Raden under den gula knappen
export const pollSub = (p, st, linked) => p.k !== 'box' ? `${st.people} av ${st.of} har röstat`
  : `${st.wishes.filter(w => w.shown != null).length} på storbilden${linked ? `, ${st.wishes.filter(w => w.wheel).length} till hjulet` : ''}`
