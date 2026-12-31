// Livefrågan i Kör quiz: panelen där värdarna väljer vilka lag som är uppe, ger bonusen och skriver
// frågan medan det händer. Lagen ser ingenting av utkastet förrän värdarna trycker "Skicka frågan".
//
// Panelen byggs en gång per fråga och ritas aldrig om medan någon skriver, så att text aldrig försvinner.
// Bara de fält som ändras skickas till databasen. Då kan Marcus skriva frågan och Simon facit samtidigt.
import { esc, call } from './ui.js'
import { fx } from './grade.js'

const OPTS = 6
const has = v => !!String(v ?? '').trim()
export const liveOptions = d => Array.from({ length: OPTS }, (_, i) => String(d?.['o' + i] ?? '').trim()).filter(Boolean)
export const liveAsk = d => ['mc', 'none'].includes(d?.ask) ? d.ask : 'text'
// Facit i utkastet, eller tomt om det inte är ifyllt än
export const liveFacit = d => liveAsk(d) === 'mc' ? String(d?.['o' + d?.right] ?? '').trim() : liveFacits(d)[0] || ''
// Fler godkända svar ("+ Godkänn också") ligger i egna fält, a0–a9, så att två värdar kan lägga till var sitt samtidigt
const ALTS = Array.from({ length: 10 }, (_, i) => 'a' + i)
// Alla godkända svar på en Skriv svar-fråga, huvudsvaret först
export const liveFacits = d => ['facit', ...ALTS].map(k => String(d?.[k] ?? '').trim()).filter(Boolean)

// Vad som saknas innan frågan går att skicka, eller null om den är klar
export function liveMissing(d) {
  if (!has(d?.label)) return 'Skriv frågan'
  if (liveAsk(d) !== 'mc') return null
  const o = liveOptions(d).map(x => x.toLowerCase())
  return o.length < 2 ? 'Skriv minst två alternativ' : new Set(o).size < o.length ? 'Två alternativ är likadana' : null
}

// onChange: något har ändrats här. onSaved: det är sparat.
export function livePanel({ onChange, onSaved }) {
  const panel = document.createElement('div'); panel.className = 'livepanel'
  let q = null, D = {}, sent = false, built = '', shown = 4
  const mine = {}     // fråga -> { fält: värde } som är ändrat här men inte bekräftat av databasen än
  const kept = {}     // nyss sparat: gäller tills en hämtning som började efteråt har kommit fram
  const fails = {}
  const opened = {}   // fråga -> extrasvar som är framme här fast de är tomma
  let timer = null, chain = Promise.resolve()
  const dirty = id => mine[id] && Object.keys(mine[id]).length > 0

  // Spara det som är ändrat. Anropen går i tur och ordning, och det som inte kom fram försöker vi med igen.
  function flush() {
    clearTimeout(timer); timer = null
    for (const id of Object.keys(mine)) if (dirty(id)) {
      const patch = { ...mine[id] }
      chain = chain.then(async () => {
        try {
          await call('live_save', { p_question: id, p_patch: patch })
          for (const k in patch) { (kept[id] ??= {})[k] = { v: patch[k], at: Date.now() }; if (mine[id]?.[k] === patch[k]) delete mine[id][k] }
          fails[id] = false; onSaved()
        } catch (e) {
          if (e?.code === 'P0001') { for (const k in patch) if (mine[id]?.[k] === patch[k]) delete mine[id][k]; onSaved(); return }   // databasen sa nej: visa det som är sparat
          fails[id] = true; clearTimeout(timer); timer = setTimeout(flush, 3000)
        }
        status()
      })
    }
    return chain
  }
  function edit(id, k, v) {
    (mine[id] ??= {})[k] = v
    clearTimeout(timer); timer = setTimeout(flush, 500)
    onChange()
  }
  function set(k, v) { if (q) { D[k] = v; edit(q.id, k, v); status() } }

  // Extrasvaren som syns: de som är ifyllda och de som just har öppnats
  const alts = (id, d) => ALTS.filter(k => has(d[k]) || opened[id]?.has(k))
  function altAdd(id, d) {
    const used = alts(id, d), free = ALTS.filter(k => !used.includes(k)); if (!free.length) return null
    // Efter de andra, och en av de närmaste platserna på måfå, så att två värdar som trycker samtidigt sällan får samma ruta
    const after = free.filter(k => !used.length || k > used.at(-1)), pick = (after.length ? after : free).slice(0, 3)
    const k = pick[Math.floor(Math.random() * pick.length)]
    ;(opened[id] ??= new Set()).add(k); return k
  }
  function altDel(id, k) { opened[id]?.delete(k); edit(id, k, '') }
  // Raderna läggs till och tas bort en och en, så att den som skriver i en annan ruta inte störs
  function drawAlts() {
    const box = panel.querySelector('.lvalts'); if (!box) return
    const want = alts(q.id, D)
    for (const el of [...box.children]) if (!want.includes(el.dataset.k) && !el.contains(document.activeElement)) el.remove()
    want.forEach(k => {
      if (box.querySelector(`[data-k=${k}]`)) return
      const el = document.createElement('div'); el.className = 'lvalt'; el.dataset.k = k
      el.innerHTML = `<input data-l="${k}" maxlength="200" autocomplete="off" placeholder="Också rätt" aria-label="Också rätt svar"><button data-laltdel="${k}" aria-label="Ta bort svaret">×</button>`
      box.insertBefore(el, [...box.children].find(x => x.dataset.k > k) || null)
    })
    panel.querySelector('[data-laltadd]').hidden = want.length >= ALTS.length
  }

  function status() {
    const el = panel.querySelector('.lvstat'); if (!el || !q) return
    const miss = liveMissing(D), save = fails[q.id] ? 'Kunde inte spara, försöker igen…' : dirty(q.id) ? 'Sparar…' : ''
    el.textContent = save || (sent ? (liveFacit(D) ? 'Frågan är skickad till lagen' : 'Frågan är skickad. Facit kan ni fylla i när som helst.')
      : miss ? `${miss}. Lagen ser inget av det här.` : 'Klar att skicka. Lagen ser den inte än.')
    const b = panel.querySelector('[data-act=lsend]'); if (b) b.disabled = !!miss || b.dataset.open !== '1'
  }

  function build() {
    const ask = liveAsk(D), dis = sent ? 'disabled' : ''
    for (let i = OPTS - 1; i >= shown; i--) if (has(D['o' + i])) { shown = i + 1; break }
    panel.innerHTML = `<div class="lvup"></div>
      <div class="kseg lvask" role="group" aria-label="Typ av fråga">${[['text', 'Skriv svar'], ['mc', 'Flerval'], ['none', 'Bara poäng']].map(([v, l]) =>
        `<button data-lask="${v}" aria-pressed="${ask === v}" ${dis}>${l}</button>`).join('')}</div>
      ${ask === 'none' ? '<p class="mut small">Ingen fråga den här gången. Dela ut poängen och stäng när ni är klara.</p>' : `
      <label>Frågan<textarea data-l="label" rows="3" maxlength="300" placeholder="Vad hette låten de sjöng?"></textarea></label>
      ${ask === 'text' ? '<label>Rätt svar <small>(kan fyllas i senare)</small><input data-l="facit" maxlength="200" autocomplete="off"></label><div class="lvalts"></div><button class="link" data-laltadd>+ Godkänn också</button>'
        : `<div class="lvopts"><p>Alternativ <small>(tryck på bocken vid det rätta)</small></p>${Array.from({ length: shown }, (_, i) => `<div><input data-l="o${i}" maxlength="100" autocomplete="off" aria-label="Alternativ ${'ABCDEF'[i]}" placeholder="${'ABCDEF'[i]}" ${dis}><button data-lright="${i}" aria-label="Alternativ ${'ABCDEF'[i]} är rätt">✓</button></div>`).join('')}
          ${shown < OPTS && !sent ? '<button class="link" data-lmore>+ Ett alternativ till</button>' : ''}</div>`}
      <p class="mut small lvstat" aria-live="polite"></p>
      <div class="lvsend"></div>`}<div class="lvless"></div>`
    fill(true)
  }
  // Lägg in värdena. Fältet som någon skriver i just nu rörs inte.
  function fill(all) {
    drawAlts()
    panel.querySelectorAll('[data-l]').forEach(el => { const v = String(D[el.dataset.l] ?? ''); if (el.value !== v && (all || el !== document.activeElement)) el.value = v })
    panel.querySelectorAll('[data-lright]').forEach(b => b.setAttribute('aria-pressed', String(D.right) === b.dataset.lright && has(D['o' + b.dataset.lright])))
    status()
  }

  panel.addEventListener('input', e => { if (e.target.dataset.l) { set(e.target.dataset.l, e.target.value); fill() } })
  panel.addEventListener('focusout', () => { if (timer) flush(); if (q) fill(true) })
  panel.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return
    if (b.dataset.lask) { set('ask', b.dataset.lask); built = ''; draw() }
    if (b.dataset.lright) { if (has(D['o' + b.dataset.lright])) { set('right', b.dataset.lright); fill() } else panel.querySelector(`[data-l=o${b.dataset.lright}]`).focus() }
    if ('laltadd' in b.dataset) { const k = altAdd(q.id, D); fill(); panel.querySelector(`[data-l=${k}]`)?.focus() }
    if (b.dataset.laltdel) { b.closest('.lvalt').remove(); D[b.dataset.laltdel] = ''; altDel(q.id, b.dataset.laltdel); fill() }
    if ('lmore' in b.dataset) { shown++; built = ''; draw(); panel.querySelector(`[data-l=o${shown - 1}]`)?.focus() }
  })

  function draw() {
    const key = [q.id, sent, liveAsk(D), shown].join()
    if (key !== built) { built = key; build() } else fill()
  }
  const draft = (id, data) => ({ ...(data || {}), ...Object.fromEntries(Object.entries(kept[id] || {}).map(([k, x]) => [k, x.v])), ...(mine[id] || {}) })
  const html = (sel, h) => { const el = panel.querySelector(sel); if (el && el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h } }

  return {
    panel, flush, draft, edit, dirty, alts, altAdd, altDel,   // draft: utkastet som det ser ut här, med det som inte hunnit sparas
    loaded(started) { for (const id in kept) for (const k in kept[id]) if (kept[id][k].at < started) delete kept[id][k] },
    // Gå till det som ska skrivas härnäst. Anropas direkt i trycket, annars fäller mobilen inte upp tangentbordet.
    focus() {
      const empty = [...panel.querySelectorAll('textarea[data-l], .lvopts input[data-l]')].filter(el => !el.disabled)
      const el = empty.find(el => !has(el.value)) || empty[0]; if (!el) return
      el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' })
    },
    clear() { clearTimeout(timer); timer = null; for (const x of [mine, kept, fails, opened]) for (const id in x) delete x[id]; built = '' },
    // o: { question, data, up, teams, given, open, armed, title }
    update(o) {
      if (o.question.id !== q?.id) { shown = 4; built = ''; if (timer) flush() }
      q = o.question; sent = !!q.live.sent; D = draft(q.id, o.data)
      draw()
      const bonus = Number(q.live.bonus) || 0, left = o.teams.filter(t => o.up.includes(t.id) && !o.given.has(t.id))
      html('.lvup', `<h3>${esc(q.live.title)}: vilka är uppe?</h3><div class="lvteams">${o.teams.map(t =>
          `<button data-act="lup" data-q="${q.id}" data-t="${t.id}" data-v="${o.up.includes(t.id) ? '' : '1'}" aria-pressed="${o.up.includes(t.id)}">${t.flagHTML}<span>${esc(t.name)}</span>${o.given.has(t.id) ? `<small>+${fx(o.given.get(t.id))} p</small>` : ''}</button>`).join('') || '<p class="mut small">Inga lag än.</p>'}</div>
        ${bonus && left.length ? `<button class="pri lvgive" data-act="lbonus" data-q="${q.id}">Ge +${fx(bonus)} till ${left.map(t => esc(t.name)).join(' och ')}</button>` : ''}`)
      html('.lvsend', sent ? `<button class="${o.armed ? 'veto' : 'link'}" data-act="lback" data-q="${q.id}">${o.armed ? 'Säker? Lagens svar försvinner' : o.open ? 'Ta tillbaka frågan' : ''}</button>`
        : `<button class="pri" data-act="lsend" data-q="${q.id}" data-open="${o.open ? 1 : 0}">Skicka frågan</button>${o.open ? '' : '<p class="mut small">Går att skicka när slajden visas på storbilden.</p>'}`)
      html('.lvless', q.live.extra && !sent && !o.given.size ? `<button class="link" data-act="lless" data-q="${q.id}">Ta bort den här extrafrågan</button>` : '')
      status()
    }
  }
}
