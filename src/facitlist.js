// Frågor och facit: ett fönster i redigeraren med alla frågor uppifrån och ner, utan slajdernas utseende.
// Här ändras bara facit. Frågetexten, bilderna och frågetypen ändras på slajden.
// Fönstret läser och skriver direkt i presentationen, så slajden, panelen och den andra värden ser samma sak.
import { esc } from './ui.js'
import { TF, ALT_MAX, BRAIN_MAX, altList, altAdd, altDel, deckToQuiz } from './slides.js'
import { LETTERS, mcRows, setRows } from './mc.js'
import { lines, sldFmt } from './grade.js'

const has = v => String(v ?? '').trim() !== ''
const filled = list => (list || []).filter(has)
const one = q => ['buzz', 'trap'].includes(q.kind)   // frågor där facit är ett enda svar i q.answer
// Saknar frågan svar? Livefrågan skrivs under kvällen, och i Ropa ut är facit bara en lapp till värdarna.
export function noAnswer(q) {
  if (q.kind === 'text') return q.facit.some(f => !has(f))
  if (q.kind === 'mc') return !mcRows(q).some(r => r.ok && (has(r.t) || r.img))
  if (q.kind === 'tf') return !has(q.facit)
  if (q.kind === 'brain') return !filled(q.items).length
  if (q.kind === 'buzz') return q.mode === 'write' && !has(q.answer)
  if (q.kind === 'trap' || q.kind === 'sld') return !has(q.answer)
  if (q.kind === 'pin') return q.x == null
  if (q.kind === 'seg') return q.facit.flat().some(f => !has(f))
  if (q.kind === 'ord') return filled(q.items).length < 2
  if (q.kind === 'pair') return q.pairs.some(p => !(has(p.l) || p.li) || !(has(p.r) || p.ri))
  return false
}
const several = q => q.kind === 'brain' || !!q.multi || filled((q.alts || []).flat(2)).length > 0
const NOTE = { brain: 'Kasta in, 1 p per träff', buzz: 'Snabbhet', trap: 'Trappan', sld: 'Reglage', pin: 'Fäst svar', seg: 'Segment', ord: 'Ordning', pair: 'Para ihop', live: 'Live' }
// Facit som text, för de frågor som ändras på slajden
function shown(q) {
  if (q.kind === 'live') return 'Skrivs under kvällen'
  if (noAnswer(q)) return q.kind === 'pin' ? 'Punkten saknas' : 'Rätt svar saknas'
  if (q.kind === 'pin') return 'Punkten på bilden'
  const z = deckToQuiz(structuredClone(q))
  if (q.kind === 'sld') return sldFmt(z.layout, z.facit[0])
  return lines(z.layout, z.facit).map((l, i) => q.kind === 'pair' ? l : `${i + 1}. ${l}`).join('\n')
}
const words = q => [q.label, q.answer, ...(q.alts || []), ...(q.kind === 'text' ? [q.facit] : q.kind === 'mc' ? [q.options] : q.kind === 'tf' ? [] : [q.items, q.facit])].flat(3).filter(Boolean).join(' ').toLowerCase()

// slides(): slajderna just nu, locked: quizet har börjat, snap(): kopia för ångra, changed(): spara, go(id): öppna slajden
export function createFacitList({ dlg, slides, locked, snap, changed, go, onClose }) {
  let show = 'all', seen = null, open = null, undo = null, stale = false, down = false, timer
  const $ = s => dlg.querySelector(s), dis = locked ? 'disabled' : ''
  const questions = () => slides().filter(s => s.kind === 'question' && s.q)
  const slideOf = id => slides().find(s => s.id === id)
  // Listan som brickorna hör till: extrasvaren för fält k, eller alla rätta svar i Kasta in
  const listOf = (q, k) => q.kind === 'brain' ? q.items : altList(q, k)
  const mainAt = (q, k) => one(q) ? q.answer : q.kind === 'seg' ? q.facit[Math.floor(k / q.cols.length)]?.[k % q.cols.length] : q.kind === 'text' ? q.facit[k] : ''
  const limit = q => q.kind === 'brain' ? BRAIN_MAX : ALT_MAX

  const chips = (s, k, label, short) => { const q = s.q, key = `${s.id}|${k}`
    return `<div class="fachips">${listOf(q, k).map((c, i) => has(c) ? `<span class="fachip"><span>${esc(c)}</span>${locked ? '' : `<button data-x="del" data-k="${k}" data-i="${i}" aria-label="Ta bort ${esc(c)}">×</button>`}</span>` : '').join('')}${
      locked || filled(listOf(q, k)).length >= limit(q) ? '' : open === key ? `<input id="fanew" data-k="${k}" maxlength="200" placeholder="Skriv och tryck Enter" aria-label="${esc(label)}" enterkeyhint="done" autocomplete="off">`
        : `<button class="faadd" data-x="add" data-k="${k}"${short ? ` title="Godkänn också" aria-label="${esc(label)}">+` : `>+ ${label}`}</button>`}</div>` }
  const main = (id, k, v, ph = 'Rätt svar saknas', name = 'Rätt svar') => `<input class="famain" id="fa-${esc(id)}-${k}" data-k="${k}" value="${esc(v || '')}" maxlength="200" placeholder="${ph}" aria-label="${esc(name)}" autocomplete="off" ${dis}>`
  const opt = (i, on, html) => `<button class="faopt" data-x="opt" data-i="${i}" aria-pressed="${on}" ${dis}>${on ? '✓ ' : ''}${html}</button>`
  function answer(s) {
    const q = s.q
    if (q.kind === 'text') return q.fields.map((f, k) => `<div class="faf">${q.fields.length > 1 ? `<span class="mut">${esc(f)}</span>` : ''}${main(s.id, k, q.facit[k])}${chips(s, k, 'Godkänn också')}</div>`).join('')
    if (q.kind === 'tf') return `<div class="fachips">${TF.map((o, i) => opt(i, q.facit === o, o)).join('')}</div>`
    if (q.kind === 'mc') return `<div class="fachips">${mcRows(q).map((r, i) => has(r.t) || r.img ? opt(i, r.ok, `${/^https:\/\//.test(r.img) ? `<img src="${esc(r.img)}" alt="">` : ''}${esc(r.t.trim() || `Bild ${LETTERS[i]}`)}`) : '').join('')}</div>`
    if (q.kind === 'brain') return chips(s, 0, 'Ett rätt svar till')
    if (one(q)) return `<div class="faf">${main(s.id, 0, q.answer, q.kind === 'buzz' && q.mode !== 'write' ? 'Valfritt, en lapp till er' : undefined)}${chips(s, 0, 'Godkänn också')}</div>`
    if (q.kind === 'seg') { const nc = q.cols.length, name = (r, j) => `rad ${r + 1}, ${q.cols[j]}`
      return `<div class="faseg${nc > 2 ? ' many' : ''}" style="--n:${nc}"><div class="fah"><span></span>${q.cols.map(c => `<span class="mut">${esc(c)}</span>`).join('')}</div>${q.facit.map((row, r) =>
        `<div><span class="mut">${r + 1}</span>${row.map((v, j) => `<div class="faf" data-c="${esc(q.cols[j])}">${main(s.id, r * nc + j, v, 'Saknas', `Rätt svar, ${name(r, j)}`)}${chips(s, r * nc + j, `Godkänn också, ${name(r, j)}`, true)}</div>`).join('')}</div>`).join('')}</div>` }
    return `<div class="fasee"><b>${esc(shown(q))}</b><button class="link" data-x="go">${locked ? 'Visa slajden' : 'Ändra på slajden'}</button></div>`
  }
  const row = s => `<span class="fanr">${s.ref?.n ?? ''}</span><div class="fat">${esc(s.q.label || 'Frågan har ingen text än')}${s.q.bet || NOTE[s.q.kind] ? `<small>${s.q.bet ? `Satsa: ${esc(s.q.bet.cat || 'utan kategori')}` : NOTE[s.q.kind]}</small>` : ''}</div><div class="faa">${answer(s)}</div>`

  function stat() {
    const all = questions(), n = all.filter(s => noAnswer(s.q)).length
    $('#fastat').textContent = `${all.length} ${all.length === 1 ? 'fråga' : 'frågor'}, ${n ? `${n} saknar svar` : 'alla har svar'}`
    $('[data-v=miss]').textContent = `Saknas${n ? ` (${n})` : ''}`
  }
  // Vilka frågor som visas bestäms när man väljer eller söker. Då försvinner inte en rad mitt i att man fyller i den.
  function choose() {
    const t = $('#fafind').value.trim().toLowerCase()
    seen = show === 'all' && !t ? null : new Set(questions().filter(s => (show !== 'miss' || noAnswer(s.q)) && (show !== 'more' || several(s.q)) && (!t || words(s.q).includes(t))).map(s => s.id))
  }
  function draw() {
    stale = false
    const box = $('#falist'), ae = document.activeElement, key = dlg.contains(ae) && ae.id, sel = key && box.contains(ae) ? [ae.selectionStart, ae.selectionEnd] : null, draft = $('#fanew')?.value
    const out = []; let g = null
    for (const s of slides()) {
      if (s.kind === 'round') { g = { t: s.title || 'Runda utan namn', rows: [] }; out.push(g); continue }
      if (s.kind !== 'question' || !s.q) continue
      if (!g || (!s.ref?.g && !g.solo)) { g = { t: out.length ? 'Utanför rundorna' : 'Frågorna', solo: true, rows: [] }; out.push(g) }
      if (!seen || seen.has(s.id)) g.rows.push(`<li class="faq${noAnswer(s.q) ? ' miss' : ''}" data-id="${esc(s.id)}">${row(s)}</li>`)
    }
    box.innerHTML = out.filter(x => x.rows.length).map(x => `<h3>${esc(x.t)}</h3><ol>${x.rows.join('')}</ol>`).join('')
      || `<p class="mut fanone">${!questions().length ? 'Det finns inga frågor än.' : show === 'miss' && !$('#fafind').value.trim() ? 'Alla frågor har svar.' : 'Inget matchar.'}</p>`
    dlg.querySelectorAll('#fafilt button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === show))
    stat()
    const next = $('#fanew')
    if (next && draft) next.value = draft
    if (next) next.focus()
    else if (key && sel) { const el = document.getElementById(key); if (el) { el.focus(); try { el.setSelectionRange(...sel) } catch { /* saknar markör */ } } }
  }
  function say(text, back) {
    undo = back; $('#fasay').hidden = false; $('#fasay button').hidden = !back; $('#fasay span').textContent = text
    clearTimeout(timer); timer = setTimeout(() => { $('#fasay').hidden = true; undo = null }, 6000)
  }
  const put = fn => { snap(); fn(); changed() }
  // Lägg in ett extrasvar. Tomma rutor och dubbletter hoppas över.
  function add(q, k, v) {
    v = v.trim()
    if (!v || [...listOf(q, k), mainAt(q, k) ?? ''].some(x => String(x).trim().toLowerCase() === v.toLowerCase())) return false
    if (q.kind === 'brain') q.items = [...filled(q.items), v]
    else altAdd(q, k, v)
    return true
  }
  // Det som står i den öppna rutan sparas när man går vidare
  function commit(stay) {
    const el = $('#fanew'); if (!el || !open) return
    const [id, k] = [open.slice(0, open.lastIndexOf('|')), +el.dataset.k], q = slideOf(id)?.q, v = el.value
    el.value = ''; if (!stay || !has(v)) open = null
    if (q && has(v)) { let ok; put(() => { ok = add(q, k, v) }); if (!ok) say('Det svaret finns redan') }
  }

  dlg.addEventListener('click', e => {
    if (e.target === dlg) return dlg.close()
    const b = e.target.closest('button'); if (!b) return
    const x = b.dataset.x, li = b.closest('li'), s = li && slideOf(li.dataset.id), q = s?.q, k = +b.dataset.k, i = +b.dataset.i
    if (x === 'shut') return dlg.close()
    if (x === 'undo') { undo?.(); undo = null; $('#fasay').hidden = true; return draw() }
    const name = x === 'del' ? listOf(q, k)[i] : null   // brickan kan byta plats när den öppna rutan sparas
    commit()
    if (b.dataset.v) { show = b.dataset.v; choose() }
    if (!q || (locked && x !== 'go')) return draw()
    if (x === 'go') { dlg.close(); return go(s.id) }
    if (x === 'add') open = `${s.id}|${k}`
    if (x === 'del') {
      put(() => { if (q.kind === 'brain') q.items = q.items.filter(c => c !== name); else altDel(q, k, altList(q, k).indexOf(name)) })
      say(`${name} borttaget`, () => { const now = slideOf(s.id)?.q; if (now?.kind === q.kind) put(() => add(now, k, name)) })
    }
    if (x === 'opt') put(() => {
      if (q.kind === 'tf') { q.facit = TF[i]; return }
      const rows = mcRows(q)
      if (q.multi) rows[i].ok = !rows[i].ok; else rows.forEach((r, n) => { r.ok = n === i })
      setRows(q, rows)
    })
    draw()
  })
  dlg.addEventListener('focusin', e => { if (e.target.classList.contains('famain')) snap() })
  dlg.addEventListener('input', e => {
    if (e.target.id === 'fafind') { choose(); return draw() }
    if (!e.target.classList.contains('famain')) return
    const li = e.target.closest('li'), q = slideOf(li.dataset.id)?.q; if (!q) return
    if (one(q)) q.answer = e.target.value; else if (q.kind === 'text') q.facit[+e.target.dataset.k] = e.target.value
    else if (q.kind === 'seg') { const k = +e.target.dataset.k, nc = q.cols.length; q.facit[Math.floor(k / nc)][k % nc] = e.target.value }
    else return
    changed(); li.classList.toggle('miss', noAnswer(q)); stat()
  })
  dlg.addEventListener('keydown', e => {
    if (e.target.id !== 'fanew') return
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commit(true); draw() }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.value = ''; open = null; draw() }
  })
  // Rita inte om medan ett finger eller en mus är nere, då skulle knappen man trycker på hinna flytta sig
  const later = () => { if (down) return; if (open && document.activeElement?.id !== 'fanew') { commit(); draw() } else if (stale && !document.activeElement?.closest?.('#falist input')) draw() }
  dlg.addEventListener('pointerdown', () => { down = true })
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, () => { if (down) { down = false; if (dlg.open) setTimeout(later, 60) } })
  dlg.addEventListener('focusout', () => setTimeout(() => { if (dlg.open) later() }, 0))
  dlg.addEventListener('close', () => { commit(); open = null; clearTimeout(timer); dlg.innerHTML = ''; onClose() })

  return {
    get isOpen() { return dlg.open },
    open() {
      show = 'all'; seen = null; open = null; undo = null
      dlg.innerHTML = `<div class="fatop"><h2>Frågor och facit</h2><span id="fastat" role="status"></span><button class="ic" data-x="shut" aria-label="Stäng"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
        <div class="fatools"><input id="fafind" type="search" placeholder="Sök fråga eller svar" aria-label="Sök fråga eller svar" autocomplete="off"><div id="fafilt" role="group" aria-label="Visa"><button data-v="all">Alla</button><button data-v="miss"></button><button data-v="more">Flera svar</button></div></div>
        ${locked ? '<p class="falock">Quizet har börjat, så facit går inte att ändra här.</p>' : ''}
        <div id="falist" tabindex="-1"></div><div id="fasay" role="status" hidden><span></span><button data-x="undo">Ångra</button></div>`
      dlg.showModal(); draw(); $('#falist').focus()
    },
    // Den andra värden ändrade något. Skriver du i en ruta väntar listan tills du är klar.
    refresh() { if (!dlg.open) return; stale = true; if (!down && !document.activeElement?.closest?.('#falist input')) draw(); else stat() }
  }
}
