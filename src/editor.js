// Redigeraren: rundor och frågor i rutor att fylla i. Det går också att klistra in text.
import { sb } from './supabase.js'
import { esc, toast, call } from './ui.js'
import { parse, toSave } from './quizformat.js'
import { stripNo as strip, isSolo } from './numbers.js'
import { trapIssues } from './trap.js'
import { MC_MAX, listTxt } from './mc.js'
import { pairIssues } from './pair.js'
import { mainOf } from './grade.js'

const blankText = () => ({ kind: 'text', label: '', fields: ['Svar'], facit: [''], options: [] })
const blankMc = () => ({ kind: 'mc', label: '', fields: [], facit: '', options: ['', '', ''] })

// Vad som saknas innan det går att spara. text är hela meningen, msg bara vad som är fel.
// r är rundan i ordningen och n frågans nummer, så att redigeraren kan visa rätt slajd.
export function issues(rounds) {
  const errs = [], add = (text, r, n, msg = text) => errs.push({ text, r, n, msg })
  if (!rounds.length) add('Lägg till minst en fråga')
  let n = 0   // frågans löpande nummer
  rounds.forEach((r, i) => {
    const solo = r.solo || isSolo(r.title, r.questions.length)
    const R = r.title.trim() || `Runda ${i + 1}`
    if (!r.title.trim()) add(`Runda ${i + 1} saknar namn`, i + 1)
    if (!r.questions.length) add(`${R} har inga frågor`, i + 1)
    r.questions.forEach(q => {
      const nr = ++n, Q = solo ? `Fråga ${nr}` : `Fråga ${nr} (${R})`, bad = msg => add(`${Q}: ${msg}`, i + 1, nr, msg)
      if (!q.label.trim()) bad(`${q.live ? 'rubriken' : 'frågetexten'} saknas`)
      if (q.bet) {
        if (!String(q.bet.cat || '').trim()) bad(`kategorin saknas`)
        if (!(q.bet.max >= 1 && q.bet.max <= 10) || q.bet.max % 1) bad(`högsta insatsen ska vara 1–10 hela poäng`)
      }
      if (q.live) {
        const b = q.live.bonus
        if (!(b >= 0 && b <= 10) || b * 2 % 1) bad(`bonusen ska vara 0–10 poäng (halva går bra)`)
      } else if (q.layout?.pin) {
        const [x, y, g, yl] = q.facit
        if (!q.layout.pin.img) bad(`ladda upp en bild`)
        else if (x == null || y == null) bad(`klicka på bilden där rätt svar är`)
        else if (!(g >= 0) || !(yl >= g)) bad(`den gula ringen måste vara minst lika stor som den gröna`)
      } else if (q.layout?.slider) {
        const { min, max, step } = q.layout.slider, [v, g, y] = q.facit
        if (!(min < max)) bad(`reglagets min måste vara mindre än max`)
        else if (!(step > 0) || (max - min) / step > 100000) bad(`reglagets steg är för litet`)
        else if (v == null || v < min || v > max) bad(`rätt svar måste ligga mellan ${min} och ${max}`)
        else if (!(g >= 0) || !(y >= g)) bad(`halv poäng måste ha minst lika stort spann som full poäng`)
      } else if (q.layout?.brain) {
        const { max, bonus } = q.layout.brain
        if (!q.facit.length) bad(`skriv minst ett rätt svar i listan`)
        if (q.facit.length > 50) bad(`högst 50 rätta svar`)
        if (new Set(q.facit.map(o => o.toLowerCase())).size !== q.facit.length) bad(`två rätta svar är likadana`)
        if (max != null && !(max >= 1 && max <= 200)) bad(`spärren ska vara mellan 1 och 200 förslag (eller tom)`)
        if (!(bonus >= 0 && bonus <= 10) || bonus * 2 % 1) bad(`bonusen ska vara 0–10 poäng (halva går bra)`)
      } else if (q.layout?.buzz) {
        const { mode, pts } = q.layout.buzz
        if (mode === 'write' && !String(mainOf(q.facit[0]) || '').trim()) bad(`skriv rätt svar (appen rättar i dragordning)`)
        if (!(pts >= 0.5 && pts <= 10) || pts * 2 % 1) bad(`poängen för rätt svar ska vara ½–10`)
      } else if (q.layout?.trap) trapIssues(q).forEach(bad)
      else if (q.layout?.pair) pairIssues(q, bad)
      else if (q.layout?.order) {
        if (q.facit.length < 2) bad(`minst 2 saker att sortera`)
        if (new Set(q.facit.map(o => o.toLowerCase())).size !== q.facit.length) bad(`två saker är likadana`)
      } else if (q.layout?.cols) {
        if (q.layout.cols.some(c => !String(c).trim())) bad(`en kolumn saknar namn`)
        const n = q.facit.filter(f => !String(mainOf(f)).trim()).length
        if (n) bad(`${n} ${n === 1 ? 'ruta saknar' : 'rutor saknar'} rätt svar`)
      } else if (q.kind === 'text') {
        q.fields.forEach((f, k) => {
          if (!f.trim()) bad(`ett svarsfält saknar namn`)
          if (!mainOf(q.facit[k])?.trim()) bad(`rätt svar saknas${q.fields.length > 1 ? ` för "${f || 'fältet'}"` : ''}`)
        })
      } else {
        const opts = q.options.map(o => o.trim()).filter(Boolean)
        if (opts.length < 2) bad(`minst 2 alternativ`)
        if (new Set(opts.map(o => o.toLowerCase())).size !== opts.length) bad(`två alternativ är likadana`)
        const m = q.layout?.mc
        if (m?.multi) {
          if (!q.facit.length) bad(`markera vilka alternativ som är rätt`)
          else if (m.all && m.pick && m.pick < q.facit.length) bad(`laget får bara välja ${m.pick}, men ${q.facit.length} är rätt och allt måste vara rätt`)
        } else if (!q.facit || !opts.includes(q.facit.trim())) bad(`välj vilket alternativ som är rätt`)
      }
    })
  })
  return errs
}
export const check = rounds => issues(rounds).map(e => e.text)

// Rensa tomma flervalsalternativ innan det sparas
export const clean = rounds => rounds.map(r => ({
  title: r.title.trim(),
  questions: r.questions.map(q => q.kind === 'mc' && q.layout?.mc ? { ...q, label: q.label.trim() } : q.kind === 'mc'
    ? { ...q, label: q.label.trim(), options: q.options.map(o => o.trim()).filter(Boolean), facit: q.facit.trim() }
    : { ...q, label: q.label.trim(), fields: q.fields.map(f => f.trim()), facit: q.layout?.slider || q.layout?.pin || q.layout?.trap ? [...q.facit] : q.facit.map(f => Array.isArray(f) ? f.map(x => x.trim()) : f.trim()) })
}))

export async function editorView(app, quiz) {
  const [src, deck] = await Promise.all([call('quiz_source', { p_quiz: quiz.id }), call('get_presentation', { p_quiz: quiz.id }).catch(() => null)])
  const started = src.some(r => r.status !== 'draft')
  const back = `/?vard&quiz=${encodeURIComponent(quiz.join_code)}`
  const draftKey = `quiz-utkast2-${quiz.id}`
  const fromDb = src.map(r => ({ title: r.title, questions: r.questions.map(q => ({
    kind: q.kind, label: strip(q.label), fields: [...q.fields], options: [...q.options],
    facit: q.kind === 'mc' && !Array.isArray(q.facit) ? q.facit : [...q.facit], ...(q.layout ? { layout: q.layout } : {}), ...(q.live ? { live: q.live } : {}), ...(q.bet ? { bet: q.bet } : {}) })) }))
  const savedJson = JSON.stringify(fromDb)
  let rounds
  try { rounds = JSON.parse(localStorage.getItem(draftKey)) } catch {}
  if (!Array.isArray(rounds)) rounds = fromDb.length ? fromDb : [{ title: 'Runda 1', questions: [blankText()] }]
  const dis = started ? 'disabled' : ''

  app.innerHTML = `
    <div class="hosthead"><div><p class="kick">Redigera quiz</p><h1>${esc(quiz.title)}</h1></div>
      <a class="link" href="${back}">Tillbaka till värdvyn</a></div>
    <section class="box">
      <div class="row2">
        <div><label for="qt">Namn</label><input id="qt" value="${esc(quiz.title)}"></div>
        <div><label for="qd">Datum</label><input id="qd" type="date" value="${esc(quiz.quiz_date || '')}"></div>
      </div>
      <p class="mut">Kod för att gå med: <b>${esc(quiz.join_code)}</b></p>
    </section>
    ${deck?.quizInSlides ? `<p class="err"><b>Frågorna byggs nu i presentationen.</b> Ändringar här skrivs över nästa gång presentationen sparas. <a class="link" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}&presentation">Gå till presentationen</a></p>` : ''}
    ${started ? `<p class="err">Quizet har redan börjat, så frågorna är låsta. Nollställ quizet i värdvyn om du vill ändra dem.</p>` : ''}
    <div id="ed"></div>
    ${started ? '' : `<details class="box" id="paste"><summary><b>Klistra in många frågor på en gång</b> <span class="mut">(valfritt)</span></summary>
      <p class="mut">En fråga per rad: frågan, sedan <code>=</code>, sedan svaret. <code># Runda 2</code> börjar en ny runda. Flerval: <code>2010 / *2012 / 2014</code> där stjärnan är rätt svar. Flera fält: <code>[Låt] Dancing Queen | [Artist] ABBA</code>.</p>
      <textarea id="src" spellcheck="false" placeholder="# Runda 2: Film&#10;Vem regisserade Jaws? = Steven Spielberg"></textarea>
      <div class="row"><button class="sec" id="imp">Lägg till frågorna</button><label class="link filebtn">eller läs in en textfil<input type="file" id="file" accept=".txt,text/plain" hidden></label></div>
      <div id="perr"></div></details>`}
    <div class="savebar">
      <div id="errs" class="mut"></div>
      <div class="row">
        <button class="pri" id="save">Spara</button>
        <button class="sec" id="revert" ${fromDb.length ? '' : 'hidden'}>Ångra ändringar</button>
      </div>
    </div>
    <p><button class="link danger" id="del">Ta bort hela quizet</button></p>`

  const ed = document.getElementById('ed'), saveBtn = document.getElementById('save')

  // Ritar om alla rutor. Används bara när något läggs till, tas bort eller flyttas.
  function draw() {
    ed.innerHTML = rounds.map((r, i) => `
      <section class="box eround">
        <div class="rhead"><input class="rtitle" data-r="${i}" data-f="title" value="${esc(r.title)}" placeholder="Rundans namn" aria-label="Rundans namn" ${dis}>
          ${started ? '' : `<div class="tools">
            <button class="ico" data-a="rup" data-r="${i}" ${i ? '' : 'disabled'} aria-label="Flytta rundan upp">↑</button>
            <button class="ico" data-a="rdown" data-r="${i}" ${i < rounds.length - 1 ? '' : 'disabled'} aria-label="Flytta rundan ner">↓</button>
            <button class="ico" data-a="rdel" data-r="${i}" aria-label="Ta bort rundan">✕</button></div>`}</div>
        ${r.questions.map((q, j) => qcard(q, i, j, r.questions.length)).join('')}
        ${started ? '' : `<div class="row addrow"><button class="sec" data-a="addq" data-r="${i}" data-k="text">+ Fritextfråga</button>
          <button class="sec" data-a="addq" data-r="${i}" data-k="mc">+ Flervalsfråga</button></div>`}
      </section>`).join('') + (started ? '' : `<button class="sec addround" data-a="addr">+ Ny runda</button>`)
    status()
  }

  function qcard(q, i, j, n) {
    const at = `data-r="${i}" data-q="${j}"`
    const body = q.kind === 'text'
      ? `<div class="flist">${q.fields.map((f, k) => `<div class="frow">
            ${q.fields.length > 1 ? `<input ${at} data-f="field" data-k="${k}" value="${esc(f)}" placeholder="Fältets namn, t.ex. Låt" aria-label="Fältets namn" ${dis}>` : ''}
            <input class="facit" ${at} data-f="facit" data-k="${k}" value="${esc(mainOf(q.facit[k]))}" placeholder="Rätt svar${q.fields.length > 1 && f ? ` (${esc(f)})` : ''}" aria-label="Rätt svar" ${dis}>
            ${q.fields.length > 1 && !started ? `<button class="ico" data-a="fdel" ${at} data-k="${k}" aria-label="Ta bort fältet">✕</button>` : ''}</div>`).join('')}</div>
          ${q.fields.length < 4 && !started ? `<button class="link" data-a="fadd" ${at}>+ Ett svarsfält till${q.fields.length === 1 ? ' (t.ex. låt och artist)' : ''}</button>` : ''}`
      : q.layout?.mc ? `<p class="mut">${q.options.map(esc).join(', ')}. Rätt: <b>${esc(listTxt(q.facit))}</b>. Frågan har bilder eller flera rätta svar och ändras i presentationen.</p>`
      : `<div class="flist">${q.options.map((o, k) => `<div class="frow">
            <input type="radio" name="right-${i}-${j}" ${at} data-f="right" data-k="${k}" ${o.trim() && o.trim() === q.facit.trim() ? 'checked' : ''} aria-label="Rätt svar" ${dis}>
            <input ${at} data-f="opt" data-k="${k}" value="${esc(o)}" placeholder="Alternativ ${k + 1}" aria-label="Alternativ ${k + 1}" ${dis}>
            ${q.options.length > 2 && !started ? `<button class="ico" data-a="odel" ${at} data-k="${k}" aria-label="Ta bort alternativet">✕</button>` : ''}</div>`).join('')}</div>
          <p class="mut hint">Klicka i rundeln framför det rätta svaret.</p>
          ${q.options.length < MC_MAX && !started ? `<button class="link" data-a="oadd" ${at}>+ Ett alternativ till</button>` : ''}`
    return `<div class="eq">
      <div class="eqhead"><b>Fråga ${rounds.slice(0, i).reduce((s, r) => s + r.questions.length, 0) + j + 1}</b>
        <div class="seg">${started ? `<span class="mut">${q.kind === 'mc' ? 'Flerval' : 'Fritext'}</span>` : `
          <button class="${q.kind === 'text' ? 'on' : ''}" data-a="kind" data-k="text" ${at}>Fritext</button>
          <button class="${q.kind === 'mc' ? 'on' : ''}" data-a="kind" data-k="mc" ${at}>Flerval</button>`}</div>
        ${started ? '' : `<div class="tools">
          <button class="ico" data-a="qup" ${at} ${j ? '' : 'disabled'} aria-label="Flytta frågan upp">↑</button>
          <button class="ico" data-a="qdown" ${at} ${j < n - 1 ? '' : 'disabled'} aria-label="Flytta frågan ner">↓</button>
          <button class="ico" data-a="qdel" ${at} aria-label="Ta bort frågan">✕</button></div>`}</div>
      <input class="qtext" ${at} data-f="label" value="${esc(q.label)}" placeholder="Frågan, t.ex. Vem sjöng Euphoria?" aria-label="Frågan" ${dis}>
      ${body}</div>`
  }

  // Uppdatera felrutan och spara utkastet i webbläsaren
  function status() {
    const errs = started ? [] : check(rounds)
    const changed = JSON.stringify(rounds) !== savedJson
    const nq = rounds.reduce((s, r) => s + r.questions.length, 0)
    document.getElementById('errs').innerHTML = errs.length
      ? `<b>Innan du kan spara:</b> ${esc(errs[0])}${errs.length > 1 ? ` <span>(och ${errs.length - 1} till)</span>` : ''}`
      : `${rounds.length} ${rounds.length === 1 ? 'runda' : 'rundor'}, ${nq} frågor. ${changed ? 'Inte sparat än.' : 'Allt är sparat.'}`
    saveBtn.disabled = started || errs.length > 0
    if (changed && !started) localStorage.setItem(draftKey, JSON.stringify(rounds)); else localStorage.removeItem(draftKey)
  }

  // Skriv: uppdatera bara data, rita inte om (så markören stannar kvar)
  ed.addEventListener('input', e => {
    const el = e.target, f = el.dataset.f; if (!f) return
    const r = rounds[el.dataset.r], q = r?.questions[el.dataset.q], k = Number(el.dataset.k)
    if (f === 'title') r.title = el.value
    if (f === 'label') q.label = el.value
    if (f === 'field') q.fields[k] = el.value
    if (f === 'facit') q.facit[k] = Array.isArray(q.facit[k]) ? [el.value, ...q.facit[k].slice(1)] : el.value
    if (f === 'opt') {
      const wasRight = q.facit.trim() && q.facit.trim() === q.options[k].trim()
      q.options[k] = el.value
      if (wasRight) q.facit = el.value
    }
    if (f === 'right') q.facit = q.options[k]
    status()
  })

  ed.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b) return
    const i = Number(b.dataset.r), j = Number(b.dataset.q), k = Number(b.dataset.k), a = b.dataset.a
    const r = rounds[i], qs = r?.questions, q = qs?.[j]
    const swap = (arr, x, y) => { [arr[x], arr[y]] = [arr[y], arr[x]] }
    let focus = null
    if (a === 'addr') { rounds.push({ title: `Runda ${rounds.length + 1}`, questions: [blankText()] }); focus = `.eround:last-of-type .qtext` }
    if (a === 'rup') swap(rounds, i, i - 1)
    if (a === 'rdown') swap(rounds, i, i + 1)
    if (a === 'rdel') {
      if (r.questions.some(x => x.label.trim()) && !confirmOnce(b, 'Säker? Tryck igen')) return
      rounds.splice(i, 1)
    }
    if (a === 'addq') { qs.push(b.dataset.k === 'mc' ? blankMc() : blankText()); focus = `[data-r="${i}"][data-q="${qs.length - 1}"][data-f="label"]` }
    if (a === 'qup') swap(qs, j, j - 1)
    if (a === 'qdown') swap(qs, j, j + 1)
    if (a === 'qdel') {
      if (q.label.trim() && !confirmOnce(b, 'Säker?')) return
      qs.splice(j, 1)
    }
    if (a === 'kind' && q.kind !== b.dataset.k) {
      const n = b.dataset.k === 'mc' ? blankMc() : blankText(); n.label = q.label; qs[j] = n
    }
    if (a === 'fadd') { if (q.fields.length === 1 && q.fields[0] === 'Svar') q.fields[0] = ''; q.fields.push(''); q.facit.push(''); focus = `[data-r="${i}"][data-q="${j}"][data-f="field"][data-k="${q.fields.length - 1}"]` }
    if (a === 'fdel') { q.fields.splice(k, 1); q.facit.splice(k, 1); if (q.fields.length === 1) q.fields[0] = 'Svar' }
    if (a === 'oadd') { q.options.push(''); focus = `[data-r="${i}"][data-q="${j}"][data-f="opt"][data-k="${q.options.length - 1}"]` }
    if (a === 'odel') { if (q.facit === q.options[k]) q.facit = ''; q.options.splice(k, 1) }
    draw()
    if (focus) ed.querySelector(focus)?.focus()
  })

  // Enter i en ruta hoppar till nästa ruta
  ed.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return
    e.preventDefault()
    const all = [...ed.querySelectorAll('input:not([type=radio])')]
    all[all.indexOf(e.target) + 1]?.focus()
  })

  function confirmOnce(b, text) {
    if (b.dataset.armed) return true
    b.dataset.armed = '1'; const old = b.textContent; b.textContent = text; b.classList.add('armed')
    setTimeout(() => { delete b.dataset.armed; b.textContent = old; b.classList.remove('armed') }, 3000)
    return false
  }

  // Klistra in text
  const imp = document.getElementById('imp')
  if (imp) {
    const ta = document.getElementById('src')
    const doImport = text => {
      const p = parse(text.includes('#') ? text : `# Runda ${rounds.length + 1}\n${text}`)
      document.getElementById('perr').innerHTML = p.errors.length
        ? `<ul class="errs">${p.errors.map(x => `<li>${x.line ? `Rad ${x.line}: ` : ''}${esc(x.msg)}</li>`).join('')}</ul>` : ''
      if (p.errors.length) return
      // Ta bort en tom startruta så den inte blir kvar
      if (rounds.length === 1 && rounds[0].questions.length === 1 && !rounds[0].questions[0].label.trim()) rounds = []
      for (const r of p.rounds) rounds.push({ title: r.title, questions: r.questions.map(({ kind, label, fields, options, facit }) => ({ kind, label, fields, options, facit })) })
      ta.value = ''; draw(); document.getElementById('paste').open = false
      toast(`${p.rounds.reduce((s, r) => s + r.questions.length, 0)} frågor tillagda. Glöm inte att spara.`)
    }
    imp.onclick = () => doImport(ta.value)
    document.getElementById('file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) doImport(await f.text()) })
  }

  document.getElementById('revert').onclick = () => { rounds = JSON.parse(savedJson); draw() }

  saveBtn.onclick = async () => {
    saveBtn.disabled = true
    try {
      await call('update_quiz', { p_quiz: quiz.id, p_title: document.getElementById('qt').value, p_date: document.getElementById('qd').value || null })
      const n = await call('save_quiz', { p_quiz: quiz.id, p_rounds: toSave(clean(rounds)) })
      localStorage.removeItem(draftKey)
      toast(`Sparat: ${n} frågor`)
      location.href = back
    } catch { status() }
  }
  if (started) {
    saveBtn.textContent = 'Spara namn och datum'
    saveBtn.disabled = false
    saveBtn.onclick = async () => {
      try { await call('update_quiz', { p_quiz: quiz.id, p_title: document.getElementById('qt').value, p_date: document.getElementById('qd').value || null }); location.href = back } catch {}
    }
  }

  let armed = false
  document.getElementById('del').onclick = async e => {
    if (!armed) {
      armed = true; e.target.textContent = 'Säker? Quizet hamnar i papperskorgen. Tryck igen.'
      setTimeout(() => { armed = false; e.target.textContent = 'Ta bort hela quizet' }, 4000)
      return
    }
    try { await call('delete_quiz', { p_quiz: quiz.id }); localStorage.removeItem(draftKey); location.href = '/?vard' } catch {}
  }

  draw()
  if (started) saveBtn.disabled = false
}

// Litet formulär för ett nytt quiz
export function newQuizForm(el) {
  el.innerHTML = `<form id="nq" class="row2 box">
      <div><label for="nt">Namn på quizet</label><input id="nt" placeholder="Musikquiz januari" required></div>
      <div><label for="nd">Datum</label><input id="nd" type="date"></div>
      <div><button class="pri">Skapa och skriv frågor</button></div></form>`
  el.querySelector('#nq').addEventListener('submit', async e => {
    e.preventDefault()
    try {
      const code = await call('create_quiz', { p_title: el.querySelector('#nt').value, p_date: el.querySelector('#nd').value || null })
      location.href = `/?vard&quiz=${encodeURIComponent(code)}&presentation`
    } catch {}
  })
}

export const listQuizzes = async () =>
  (await sb.from('quizzes').select('id, title, quiz_date, join_code, created_at').order('created_at', { ascending: false })).data || []
