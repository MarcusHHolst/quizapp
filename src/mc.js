// Flerval med bilder och flera rätta svar. Hör ihop med migration 039.
//
// Ett sådant flerval har en layout: { mc: { all, imgs, pick, multi } }
//   imgs: en bild per alternativ ('' = ingen), multi: flera kan vara rätt (då är facit en lista),
//   pick: så många får laget välja (null = hur många som helst), all: allt måste vara rätt för poäng.
// Vanliga flerval har ingen layout.
import { esc } from './ui.js'

export const MC_MAX = 8
export const LETTERS = 'ABCDEFGH'
export const isMulti = q => q?.kind === 'mc' && !!q.layout?.mc?.multi
export const hasPics = q => q?.kind === 'mc' && !!q.layout?.mc?.imgs?.some(Boolean)
// En bild utan text heter "Bild B" i databasen. Då räcker bokstaven på bilden.
export const autoName = i => `Bild ${LETTERS[i]}`
export const caption = (o, i) => o === autoName(i) ? '' : o
export const listTxt = f => Array.isArray(f) ? f.join(', ') : f ?? ''
const img = u => /^https:\/\/[^\s"'()<>\\]+$/.test(u || '') ? u : ''

// ---------- Frågan i redigeraren ----------
// Raderna i panelen: { t: texten, img, ok: rätt svar }. Äldre frågor har bara options och facit.
export const mcRows = q => q.options.map((t, i) => ({ t, img: q.imgs?.[i] || '', ok: Array.isArray(q.rights) ? !!q.rights[i] : !!t.trim() && t.trim() === String(q.facit || '').trim() }))
// Skriv tillbaka raderna. Med bara ett rätt svar behålls det första som är markerat.
export function setRows(q, rows) {
  let one = false
  if (!q.multi) rows.forEach(r => { r.ok = r.ok && !one; one ||= r.ok })
  q.options = rows.map(r => r.t); q.imgs = rows.map(r => r.img); q.rights = rows.map(r => r.ok)
  q.facit = q.multi ? '' : rows.find(r => r.ok)?.t || ''
}
// Som frågan sparas i quizet
export function mcToQuiz(q) {
  const rows = mcRows(q).filter(r => r.t.trim() || r.img), names = rows.map((r, i) => r.t.trim() || autoName(i)), right = names.filter((_, i) => rows[i].ok)
  const pics = rows.some(r => r.img), pick = Number(q.pick) || null, multi = !!q.multi
  return { kind: 'mc', label: q.label, fields: [], options: names, facit: multi ? right : right[0] || '',
    ...(pics || multi ? { layout: { mc: { all: multi && !!q.all, imgs: pics ? rows.map(r => r.img) : [], pick: multi && pick ? Math.min(pick, rows.length) : null, multi } } } : {}) }
}
export function mcFromQuiz(q, label) {
  const m = q.layout?.mc, d = { kind: 'mc', label, fields: [], options: q.options.map((o, i) => m?.imgs?.[i] ? caption(o, i) : o), facit: Array.isArray(q.facit) ? '' : q.facit }
  if (!m) return d
  return { ...d, imgs: q.options.map((_, i) => m.imgs?.[i] || ''), rights: q.options.map(o => [q.facit].flat().includes(o)), ...(m.multi ? { multi: true, all: !!m.all, pick: m.pick || '' } : {}) }
}

// ---------- Rösterna ----------
// En persons röst. När flera kan vara rätt ligger den som en lista i textform.
export function ballot(choice) { try { const a = JSON.parse(choice); return Array.isArray(a) ? a : [choice] } catch { return [choice] } }
// Lagets svar när flera kan vara rätt. Samma uträkning som mc_team i databasen: mer än hälften av rösterna,
// vid exakt hälften gäller ledarens markering (kaptenen, annars styrmannen, annars den som röstade först).
export function multiTally(q, votes, captain, mate) {
  const total = votes.length; if (!total) return { ans: [], ties: [], lead: null }
  const rank = v => v.member_id === captain ? 0 : v.member_id === mate ? 1 : 2
  const lead = [...votes].sort((a, b) => rank(a) - rank(b) || Date.parse(a.voted_at) - Date.parse(b.voted_at))[0], mine = ballot(lead.choice)
  const n = q.options.map((o, i) => ({ o, i, n: votes.filter(v => ballot(v.choice).includes(o)).length, led: mine.includes(o) }))
  const best = n.filter(x => x.n * 2 > total || (x.n * 2 === total && x.led)).sort((a, b) => b.n - a.n || b.led - a.led || a.i - b.i).slice(0, q.layout.mc.pick || n.length)
  const ans = best.length ? q.options.filter(o => best.some(x => x.o === o)) : q.options.filter(o => mine.includes(o))
  return { ans, ties: n.filter(x => x.n * 2 === total).map(x => x.o), split: !best.length, lead: lead.member_id }
}

// ---------- Poängen ----------
// 1 p per rätt alternativ, aldrig minus. Med "allt måste vara rätt" krävs exakt de rätta.
export function multiSuggest(q, final, facit) {
  const f = facit || [], hit = final.filter(o => f.includes(o)).length, exact = hit === f.length && final.length === f.length
  return { points: q.layout.mc.all ? (exact ? f.length : 0) : hit, note: exact ? '' : `${hit} av ${f.length} rätt${q.layout.mc.all && hit ? ' (allt måste vara rätt)' : ''}` }
}
// Så mycket laget kan få. Får de välja färre än det finns rätta blir det färre poäng.
export const multiFull = q => Math.max(1, Math.min((q.facit || []).length, q.layout.mc.pick || Infinity))

// ---------- Så ser alternativen ut ----------
// En liten bild med bokstav, till rättningen och mobilens facit. Text utan bild ger inget.
export function thumb(q, o) {
  const i = (q.options || []).indexOf(o), u = img(q.layout?.mc?.imgs?.[i])
  return u ? `<span class="mcth"><img src="${esc(u)}" alt="" draggable="false"><b>${LETTERS[i]}</b></span>` : ''
}
export const optText = (q, o) => { const i = (q.options || []).indexOf(o); return hasPics(q) && i >= 0 && q.layout.mc.imgs[i] ? caption(o, i) : o }
// Alternativen på rad: bild, text och ✓ eller ✗ när facit finns
export const chipsHTML = (q, list, facit) => `<div class="mcchips">${list.map(o => {
  const ok = facit == null ? null : [facit].flat().includes(o), t = optText(q, o)
  return `<span class="mcchip${ok == null ? '' : ok ? ' ok' : ' no'}">${thumb(q, o)}${t ? `<span>${esc(t)}</span>` : ''}${ok == null ? '' : `<i role="img" aria-label="${ok ? 'rätt' : 'fel'}">${ok ? '✓' : '✗'}</i>`}</span>` }).join('')}</div>`

// Bilderna på slajden: ett rutnät i samma ruta som alternativen annars står i
export const gridOf = q => { const z = mcToQuiz(q); return z.layout?.mc.imgs.length ? z.options.map((o, i) => ({ l: LETTERS[i], img: z.layout.mc.imgs[i], t: caption(o, i) })) : null }
export const gridHTML = g => `<div class="mcgrid" style="--n:${g.length <= 4 ? g.length : Math.ceil(g.length / 2)}">${g.map(x => `<div class="mccell">
  <div class="mcimg">${img(x.img) ? `<img src="${esc(x.img)}" alt="" draggable="false">` : `<span>${esc(x.t)}</span>`}<b>${esc(x.l)}</b></div>${img(x.img) && x.t ? `<p>${esc(x.t)}</p>` : ''}</div>`).join('')}</div>`

// Avslöjandet på storbilden: alla alternativ på rad, de rätta tänds och lagens flaggor hamnar under det de valde
export const revealRow = (d, flagsOf) => `<div class="mcrev" style="--n:${Math.max(4, d.options.length)}">${d.options.map((o, i) => {
  const ok = [d.facit].flat().includes(o), u = img(d.layout.mc.imgs?.[i]), t = u ? caption(o, i) : o
  return `<div class="mccell ${ok ? 'ok' : 'no'}"><div class="mcimg">${u ? `<img src="${esc(u)}" alt="">` : `<span>${esc(t)}</span>`}<b>${LETTERS[i]}</b>${ok ? '<i>✓</i>' : ''}</div>${u && t ? `<p>${esc(t)}</p>` : ''}<div class="mcwho">${flagsOf(o)}</div></div>` }).join('')}</div>`
