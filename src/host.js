// Värdvyn för Marcus och Simon: logga in, öppna och stäng rundor, följ lagen live.
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc, nice, toast, call } from './ui.js'
import { suggest, fx, show, lines, linesTxt, isSeg, isSld, isPin, sldFmt } from './grade.js'
import { pinBoardHTML } from './qcards.js'
import { flagSVG } from './flag.js'
import { listQuizzes } from './editor.js'
import { slideHTML, imageUrls, preload } from './slides.js'
import { createMixer } from './audio.js'
import { openBigScreen, keepAwake } from './screen.js'
import { cameraWatch, cameraUrl } from './camera.js'

export async function hostApp(app, quizCode) {
  const { data: { session } } = await sb.auth.getSession()
  if (!session || session.user.is_anonymous) return loginView(app)
  if (!(await call('am_i_host'))) {
    app.innerHTML = `<h1>Inte värd</h1><p>Kontot ${esc(session.user.email)} är inte inlagt som värd.</p><button class="link" id="out">Logga ut</button>`
    document.getElementById('out').onclick = logout
    return
  }
  const p = new URLSearchParams(location.search)
  // Två flikar: "Mina quiz" (/?vard) där quizen byggs, och "Kör quiz" (/?vard&quiz=KOD) för kvällen
  if (!p.has('quiz')) { const { galleryView } = await import('./gallery.js'); return galleryView(app, session.user) }
  if (p.has('redigera') || p.has('presentation')) {
    const { data: quiz } = await sb.from('quizzes').select('id, title, quiz_date, join_code').eq('join_code', quizCode).maybeSingle()
    if (!quiz) { app.innerHTML = `<h1>Hittar inget quiz med koden ${esc(quizCode)}</h1><a class="link" href="/?vard">Till Mina quiz</a>`; return }
    const { presenterView } = await import('./presenter.js'); return presenterView(app, quiz, session.user)
  }
  hostView(app, quizCode, session.user)
}

async function logout() { await sb.auth.signOut(); location.reload() }

// Flikarna högst upp i värdvyn
export function hostTabs(active) {
  const last = localStorage.getItem('senaste-quiz') || 'test'
  return `<nav class="tabs"><a class="${active === 'mina' ? 'on' : ''}" href="/?vard">Mina quiz</a><a class="${active === 'kor' ? 'on' : ''}" href="/?vard&quiz=${encodeURIComponent(last)}">Kör quiz</a></nav>`
}

// ---------- Inloggning med länk i mejlen ----------
function loginView(app) {
  app.innerHTML = `
    <p class="kick">Värdvy</p>
    <h1>Logga in som värd</h1>
    <form id="f">
      <label for="email">Din e-post</label>
      <input id="email" type="email" autocomplete="email" required>
      <button class="pri" id="go">Skicka inloggningslänk</button>
    </form>
    <div id="msg"></div>`
  document.getElementById('f').addEventListener('submit', async e => {
    e.preventDefault()
    const go = document.getElementById('go'); go.disabled = true
    const { error } = await sb.auth.signInWithOtp({
      email: document.getElementById('email').value.trim(),
      options: { emailRedirectTo: `${location.origin}/?vard` }
    })
    document.getElementById('msg').innerHTML = error
      ? `<p class="err">${esc(nice(error))}</p>`
      : `<p class="ok">Kolla din mejl och klicka på länken. Den öppnar värdvyn inloggad.</p>`
    go.disabled = false
  })
}

// ---------- Värdvyn ----------
async function hostView(app, quizCode, user) {
  const S = { quiz: null, rounds: [], teams: [], members: [], questions: [], answers: [], votes: [], grades: [], facit: {}, deck: { slides: [] } }
  const armed = {}   // "Säker?"-läge på stäng-knappen
  // Två spalter: vänster styr storbilden, höger är svar och rättning. Var och en går att fälla ihop.
  const hide = JSON.parse(localStorage.getItem('korspalter') || '{}')
  document.body.classList.add('kor')
  const unlocked = {}  // frågor som värden har låst upp för att ändra rättningen
  const quizzes = await listQuizzes()
  // Video-knapparna skickar play/paus/börja om till storbilden via samma läge som slajden
  const mixer = createMixer({
    onVideo: (i, cmd) => {
      if (quiz.display?.mode !== 'slide') return
      const d = { mode: 'slide', slide: quiz.display.slide, media: { slide: quiz.display.slide, i, cmd, n: Date.now() } }
      quiz.display = d
      call('set_display', { p_quiz: quiz.id, p_display: d }).catch(() => {})
    }
  })

  const { data: quiz } = await sb.from('quizzes').select('id, title, join_code, display').eq('join_code', quizCode).maybeSingle()
  if (!quiz) { app.innerHTML = `${hostTabs('kor')}<h1>Hittar inget quiz med koden ${esc(quizCode)}</h1><a class="link" href="/?vard">Till Mina quiz</a>`; return }
  const cam = cameraPanel()
  S.quiz = quiz
  localStorage.setItem('senaste-quiz', quiz.join_code)

  async function load() {
    const { data: z } = await sb.from('quizzes').select('display').eq('id', quiz.id).single()
    quiz.display = z?.display || { mode: 'lobby' }
    const [r, t] = await Promise.all([
      sb.from('rounds').select('id, position, title, status').eq('quiz_id', quiz.id).order('position'),
      sb.from('teams').select('id, name, created_at, flag, flag_open').eq('quiz_id', quiz.id).order('created_at')
    ])
    S.rounds = r.data || []; S.teams = t.data || []
    const rids = S.rounds.map(x => x.id), tids = S.teams.map(x => x.id)
    const q = rids.length ? await sb.from('questions').select('id, round_id, position, kind, label, fields, options, layout, revealed_at').in('round_id', rids).order('position') : { data: [] }
    S.questions = q.data || []
    const qids = S.questions.map(x => x.id)
    const [m, a, v, g] = await Promise.all([
      tids.length ? sb.from('members').select('id, team_id, name').in('team_id', tids) : { data: [] },
      qids.length ? sb.from('answers').select('team_id, question_id, vals, locked_at').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('votes').select('team_id, question_id, member_id').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('grades').select('team_id, question_id, final, points, graded').in('question_id', qids) : { data: [] }
    ])
    S.members = m.data || []; S.answers = a.data || []; S.votes = v.data || []; S.grades = g.data || []
    // Facit hämtas bara för stängda rundor
    for (const r of S.rounds.filter(r => r.status === 'closed' && !S.facit[r.id])) {
      const f = await call('host_facit', { p_round: r.id })
      S.facit[r.id] = Object.fromEntries((f || []).map(x => [x.question_id, x.facit]))
    }
  }

  // Presentationen hämtas när sidan öppnas och när du kommer tillbaka från redigeraren.
  // Alla bilder laddas i förväg, så storbilden (i samma webbläsare) visar dem direkt.
  async function loadDeck() {
    try { S.deck = await call('get_presentation', { p_quiz: quiz.id }) || { slides: [] } } catch { S.deck = { slides: [] } }
    preload(imageUrls(S.deck))
    mixer.load(S.deck)
  }
  const slideKey = `bild-${quiz.id}`
  const slideIdx = () => quiz.display?.mode === 'slide' ? S.deck.slides.findIndex(s => s.id === quiz.display.slide) : -1
  async function showSlide(i) {
    const s = S.deck.slides[i]; if (!s) return
    sessionStorage.setItem(slideKey, s.id)
    quiz.display = { mode: 'slide', slide: s.id }; render()   // svara direkt i värdvyn, databasen hinner ikapp
    await call('set_display', { p_quiz: quiz.id, p_display: { mode: 'slide', slide: s.id } })
  }
  function slideNav() {
    if (quiz.display?.mode !== 'slide') return ''
    const i = slideIdx(), n = S.deck.slides.length, s = S.deck.slides[i], next = S.deck.slides[i + 1]
    // Hör slajden till en runda visas rundans läge, så du kan öppna och stänga den härifrån
    const r = s?.ref?.r ? S.rounds.find(x => x.position === s.ref.r) : null
    const rinfo = !r ? '' : `<div class="rnow"><span>${s.kind === 'question' ? `<b>Fråga ${s.ref.q}</b> i ` : ''}<b>${esc(r.title)}</b> · ${{ draft: 'inte öppnad', open: 'öppen, lagen svarar', closed: 'stängd' }[r.status]}</span>
        ${r.status === 'draft' ? `<button class="pri small" data-act="open" data-r="${r.id}">Öppna rundan</button>`
        : r.status === 'open' ? `<button class="${armed[r.id] ? 'veto' : 'sec'} small" data-act="close" data-r="${r.id}">${armed[r.id] ? 'Säker? Tryck igen för att stänga' : 'Stäng rundan'}</button>` : ''}</div>`
    return `<div class="row revnav">
        <button class="sec" data-act="slide" data-n="${i - 1}" ${i > 0 ? '' : 'disabled'}>← Förra slajden</button>
        <button class="veto" disabled>Slajd ${i + 1} av ${n}</button>
        <button class="pri" data-act="slide" data-n="${i + 1}" ${i < n - 1 ? '' : 'disabled'}>Nästa slajd →</button></div>
      ${rinfo}
      <div id="audioslot"></div>
      ${s?.notes?.trim() ? `<div class="hostnotes"><b>🗒️ Anteckningar</b><br>${esc(s.notes)}</div>` : ''}
      <div class="pnow"><div><span class="mut">Visas nu</span>${slideHTML(s)}</div>
        <div><span class="mut">${next ? 'Nästa' : 'Sista slajden'}</span>${next ? slideHTML(next) : ''}</div></div>
      <p class="mut hint">Piltangenterna (eller en presentationsklicker) bläddrar också.</p>`
  }

  const fx2 = v => String(Number(v)).replace('.', ',')
  const grade = (t, q) => S.grades.find(x => x.team_id === t.id && x.question_id === q.id)
  const total = t => S.grades.filter(g => g.team_id === t.id && g.graded).reduce((s, g) => s + Number(g.points), 0)

  // Frågorna i stängda rundor, i ordning, för att bläddra vid avslöjandet
  const revealable = () => S.rounds.filter(r => r.status === 'closed').flatMap(r => S.questions.filter(q => q.round_id === r.id))
  function revNav() {
    const list = revealable(), cur = quiz.display?.mode === 'reveal' ? list.findIndex(q => q.id === quiz.display.question) : -1
    if (!list.length) return ''
    const lbl = q => { const r = S.rounds.find(x => x.id === q.round_id); return `${r.title}, F${S.questions.filter(x => x.round_id === q.round_id).indexOf(q) + 1}` }
    if (cur < 0) return `<div class="row revnav"><button class="sec" data-act="reveal" data-q="${list[0].id}">Börja avslöja: ${esc(lbl(list[0]))}</button></div>`
    return `<div class="row revnav">
      <button class="sec" data-act="reveal" data-q="${list[cur - 1]?.id || ''}" ${cur > 0 ? '' : 'disabled'}>← Förra frågan</button>
      <button class="veto" disabled>Visar ${esc(lbl(list[cur]))}</button>
      <button class="pri" data-act="reveal" data-q="${list[cur + 1]?.id || ''}" ${cur < list.length - 1 ? '' : 'disabled'}>Nästa fråga →</button></div>`
  }

  // Rättningen av en stängd runda
  function grading(r, qs) {
    const disp = quiz.display || {}
    const allGraded = q => S.teams.every(t => grade(t, q)?.graded)
    const done = q => !!q.revealed_at && allGraded(q)
    const focusId = qs.find(q => !done(q))?.id   // frågan som är aktuell just nu
    const open = qs.map((q, i) => {
      const facit = S.facit[r.id]?.[q.id]
      const mx = q.kind === 'text' && !isPin(q) ? q.fields.length : 1, steps = []
      for (let x = 0; x <= mx; x += 0.5) steps.push(x)
      const shown = disp.mode === 'reveal' && disp.question === q.id
      const locked = done(q) && !unlocked[q.id]
      const facitTxt = facit == null ? '?' : q.kind === 'mc' ? facit : isPin(q) ? `punkten på bilden (gröna ringen ${fx2(facit[2])} %, gula ${fx2(facit[3])} % av bredden)` : isSld(q) ? `${sldFmt(q.layout, facit[0])} (±${sldFmt(q.layout, facit[1], true)} hel poäng, ±${sldFmt(q.layout, facit[2], true)} halv)` : q.layout ? linesTxt(q.layout, facit, '  ') : facit.join(' · ')
      const title = `F${i + 1}. ${esc(q.label.replace(/^Fråga \d+ · /, ''))}`
      const body = `
        <p>Facit: <b>${esc(facitTxt)}</b></p>
        ${isPin(q) && facit ? `<div class="pingrade">${pinBoardHTML(q.layout, facit, S.teams.map(t => { const f = grade(t, q)?.final; return { label: t.name, x: f?.[0], y: f?.[1] } }))}</div>` : ''}
        ${S.teams.map(t => {
          const g = grade(t, q), s = suggest(q, g?.final ?? null, facit)
          const cur = g?.graded ? Number(g.points) : null
          if (isSeg(q)) return segGrade(q, t, g, s, cur, mx, locked)
          return `<div class="gr"><div><b>${esc(t.name)}</b><div>${esc(show(q, g?.final ?? null))}</div>
              <small>${g?.graded ? 'Rättat' : `Förslag: ${fx(s.points)} p`}${s.note && s.note !== 'Blankt' ? ' · ' + esc(s.note) : ''}</small></div>
            <div class="pts">${steps.map(x => `<button class="${x === cur ? 'on' : ''}${!g?.graded && x === s.points ? ' sug' : ''}" data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${x}" aria-label="${fx(x)} poäng" ${locked ? 'disabled' : ''}>${fx(x)}</button>`).join('')}</div></div>`
        }).join('')}
        <div class="row gqfoot">
          ${(() => { const n = S.teams.filter(t => { const g = grade(t, q); return g && !g.graded }).length
            return n ? `<button class="sec" data-act="accept" data-r="${r.id}" data-q="${q.id}">Godkänn förslagen (${n})</button>` : '<span class="ok">Frågan är rättad</span>' })()}
          ${locked
            ? `<button class="sec" disabled>${shown ? 'Visas på storbilden' : 'Godkänd och avslöjad'}</button>
               <button class="link" data-act="unlock" data-q="${q.id}">🔓 Lås upp för att ändra</button>`
            : `<button class="${shown ? 'veto' : 'pri'}" data-act="reveal" data-q="${q.id}">${shown ? 'Visas på storbilden' : done(q) ? 'Visa igen på storbilden' : 'Godkänn och avslöja på storbilden'}</button>
               ${unlocked[q.id] ? `<button class="link" data-act="relock" data-q="${q.id}">🔒 Klar, lås igen</button>` : ''}`}
        </div>`
      // Avslöjade och rättade frågor fälls ihop. Den aktuella frågan får fokus.
      if (done(q)) return `<details class="gq done" id="d-q-${q.id}"${unlocked[q.id] ? ' open' : ''}>
        <summary><span class="h3">${title}</span><span class="mut"> ✓ Avslöjad · ${esc(facitTxt)}</span></summary>${body}</details>`
      return `<div class="gq${q.id === focusId ? ' focus' : ''}"><div class="rhead"><h3>${title}</h3></div>${body}</div>`
    }).join('')
    const left = S.teams.length * qs.length - S.grades.filter(g => g.graded && qs.some(q => q.id === g.question_id)).length
    return `${open}
      ${left ? '' : '<p class="ok">Alla svar i rundan är rättade.</p>'}`
  }

  // Segment: lagets rutnät i färg (grönt rätt, gult stavfel, rött fel). Klicka på en ruta för att ge
  // eller ta bort dess poäng, och −½/+½ för halva poäng. Det som sparas är lagets totala poäng.
  const segKey = (t, q) => `segruta-${t.id}-${q.id}`
  const segOver = (t, q) => { try { return JSON.parse(localStorage.getItem(segKey(t, q))) || {} } catch { return {} } }
  function segGrade(q, t, g, s, cur, mx, locked) {
    const f = g?.final, nc = q.layout.cols.length, over = segOver(t, q), shown = cur ?? s.points
    const rows = s.rows || []
    const grid = f == null || !f.some(Boolean) ? '<div class="mut">Blankt</div>' : `<div class="sgrid c${nc}">${rows.map((row, r) => `
      <span class="sgn">${r + 1}${q.layout.any && row.to !== r ? `<small>→${row.to + 1}</small>` : ''}</span>${row.cells.map((c, j) => {
        const k = r * nc + j, good = over[k] ?? c.ok
        return `<button class="sgc ${good ? (c.ok && !c.exact && over[k] == null ? 'typo' : 'ok') : 'no'}" data-act="segcell" data-t="${t.id}" data-q="${q.id}" data-k="${k}" data-good="${good ? 1 : 0}" data-cur="${shown}" title="Facit: ${esc(s.rows ? (S.facit[q.round_id]?.[q.id]?.[row.to * nc + j] || '') : '')}" ${locked ? 'disabled' : ''}>${esc(f[k] || '–')}</button>` }).join('')}`).join('')}</div>`
    return `<div class="gr segr"><div><b>${esc(t.name)}</b> <small>${g?.graded ? 'Rättat' : `Förslag: ${fx(s.points)} p`}${s.note && s.note !== 'Blankt' ? ' · ' + esc(s.note) : ''}</small>${grid}</div>
      <div class="segpts"><button data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${Math.max(0, shown - 0.5)}" aria-label="Ta bort en halv poäng" ${locked || shown <= 0 ? 'disabled' : ''}>−½</button>
        <b class="${g?.graded ? '' : 'sug'}">${fx(shown)} <small>av ${mx}</small></b>
        <button data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${Math.min(mx, shown + 0.5)}" aria-label="Lägg till en halv poäng" ${locked || shown >= mx ? 'disabled' : ''}>+½</button></div></div>`
  }

  function cell(r, q, t) {
    if (r.status === 'closed') {
      const f = S.grades.find(x => x.team_id === t.id && x.question_id === q.id)?.final
      if (f == null) return '<td class="mut">Blankt</td>'
      return `<td>${esc(Array.isArray(f) ? f.filter(Boolean).join(' · ') : f)}</td>`
    }
    if (q.kind === 'text') {
      const a = S.answers.find(x => x.team_id === t.id && x.question_id === q.id)
      if (a?.locked_at) return '<td class="s-L">Låst</td>'
      if (a?.vals?.some(v => v.trim())) return '<td>Utkast</td>'
      return '<td class="mut">–</td>'
    }
    const n = S.votes.filter(x => x.team_id === t.id && x.question_id === q.id).length
    return n ? `<td>${n} ${n === 1 ? 'röst' : 'röster'}</td>` : '<td class="mut">–</td>'
  }

  function render() {
    // Behåll det som är utfällt och det som är ifyllt när sidan ritas om
    const openD = [...app.querySelectorAll('details[id]')].filter(d => d.open).map(d => d.id)
    const status = { draft: 'Inte öppnad', open: 'Öppen', closed: 'Stängd' }
    app.innerHTML = `${hostTabs('kor')}
      <div class="hosthead"><div><p class="kick">Kör quiz</p><h1>${esc(quiz.title)}</h1></div>
        <p class="mut">Inloggad som ${esc(user.email)} · <button class="link" id="out">Logga ut</button></p></div>
      <div class="quizbar">
        <label for="pick" class="mut">Quiz:</label>
        <select id="pick">${quizzes.map(z => `<option value="${esc(z.join_code)}" ${z.id === quiz.id ? 'selected' : ''}>${esc(z.title)}${z.quiz_date ? ' · ' + esc(z.quiz_date) : ''}</option>`).join('')}</select>
        <a class="link" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}&presentation">Presentation och frågor</a>
      </div>
      <div class="colbtns"><button class="${hide.left ? 'sec' : 'veto'} small" data-act="col" data-v="left" aria-pressed="${!hide.left}">◧ Storbilden</button><button class="${hide.right ? 'sec' : 'veto'} small" data-act="col" data-v="right" aria-pressed="${!hide.right}">Svar och rättning ◨</button></div>
      <div class="hostcols${hide.left ? ' noleft' : ''}${hide.right ? ' noright' : ''}"><div class="hleft">
      <div class="stickybar">
        <div class="sbtop"><span><b>Storbilden</b> <span class="mut">visar nu ${esc({ lobby: 'QR och lag', slide: 'presentationen', status: 'rundstatus', grading: 'att värdarna rättar', reveal: 'ett avslöjande', scores: 'ställningen', podium: 'prispallen', camera: 'kameran' }[quiz.display?.mode] || '')}</span></span>
          <span class="row"><button class="${quiz.display?.mode === 'camera' ? 'veto' : 'sec'} small" data-act="camera">📷 Kamera</button>
          <button class="sec small" data-act="bigscreen">🖥️ Öppna storbilden</button></span></div>
        <div id="screenpick"></div>
        <div id="camslot"></div>
        <div class="row">${[['lobby', 'QR och lag'], ['slide', 'Presentation'], ['status', 'Rundstatus'], ['scores', 'Ställning']].map(([m, l]) =>
          `<button class="${quiz.display?.mode === m ? 'veto' : 'sec'}" data-act="display" data-m="${m}">${l}</button>`).join('')}</div>
        ${S.rounds.length && S.rounds.every(r => r.status === 'closed') ? `<div class="row revnav">
          <button class="${quiz.display?.mode === 'podium' ? 'veto' : 'pri'}" data-act="display" data-m="podium">🏆 Visa vinnarna på prispallen${(() => { const n = S.grades.filter(g => !g.graded).length; return n ? ` (${n} svar är inte rättade)` : '' })()}</button></div>` : ''}
        ${slideNav()}
        ${quiz.display?.mode === 'slide' ? '' : revNav()}
        ${quiz.display?.mode === 'slide' ? '' : '<div id="audioslot"></div>'}
      </div>
      <section class="box">
        <h2>Lag (${S.teams.length})</h2>
        <div class="tchips">${S.teams.map(t => `<span>${flagSVG(t.flag, t.name, 'fchip')}${esc(t.name)} <small>${S.members.filter(m => m.team_id === t.id).length} pers</small>
          ${S.rounds.some(r => r.status !== 'draft') ? `<button class="link" data-act="hflag" data-t="${t.id}" data-v="${t.flag_open ? 'lock' : 'unlock'}" title="${t.flag_open ? 'Lås flaggan igen' : 'Låt kaptenen ändra flaggan'}">${t.flag_open ? '🔒' : '🔓'}</button>` : ''}
          ${t.flag ? `<button class="link" data-act="hflag" data-t="${t.id}" data-v="reset" title="Ta bort flaggan så att kaptenen gör en ny">↺</button>` : ''}</span>`).join('') || '<span class="mut">Inga lag än</span>'}</div>
        ${S.teams.length ? '<p class="mut small">Kaptenerna gör lagens flaggor tills första rundan öppnas. 🔓 låter ett lag ändra sin flagga igen och ↺ tar bort den.</p>' : ''}
        <details class="qrd" id="d-qr"><summary>Visa QR-kod för att gå med i quizet</summary>
          <div class="qr"><img id="qq" alt="QR-kod till quizet"><p>${esc(location.origin)}/?quiz=${esc(quiz.join_code)}</p></div></details>
      </section></div><div class="hright">
      ${S.grades.some(g => g.graded) ? `<section class="box"><h2>Ställning just nu</h2><table><thead><tr><th>Lag</th><th>Poäng</th></tr></thead><tbody>${[...S.teams].sort((a, b) => total(b) - total(a)).map(t => `<tr><td>${esc(t.name)}</td><td>${fx(total(t))}</td></tr>`).join('')}</tbody></table></section>` : ''}
      ${S.rounds.map(r => {
        const qs = S.questions.filter(q => q.round_id === r.id)
        const btn = r.status === 'draft' ? `<button class="pri small" data-act="open" data-r="${r.id}">Öppna rundan</button>`
          : r.status === 'open' ? `<button class="${armed[r.id] ? 'veto' : 'pri'} small" data-act="close" data-r="${r.id}">${armed[r.id] ? 'Säker? Tryck igen för att stänga' : 'Stäng rundan'}</button>`
          : `<button class="link" data-act="open" data-r="${r.id}">Öppna igen</button>`
        return `<section class="box">
          <div class="rhead"><h2>${esc(r.title)} <span class="badge b-${r.status}">${status[r.status]}</span></h2>${btn}</div>
          <p class="mut">${qs.map((q, i) => `F${i + 1}: ${esc(q.label.replace(/^Fråga \d+ · /, ''))}`).join(' · ')}</p>
          ${r.status === 'closed' ? grading(r, qs) : r.status === 'draft' ? '' : `
          <div class="scroll"><table><thead><tr><th>Lag</th>${qs.map((q, i) => `<th>F${i + 1}</th>`).join('')}</tr></thead>
          <tbody>${S.teams.map(t => `<tr><td>${esc(t.name)}</td>${qs.map(q => cell(r, q, t)).join('')}</tr>`).join('')}</tbody></table></div>
          <p class="mut">Svaren är dolda tills rundan stängs.</p>`}
        </section>`
      }).join('')}
      ${S.rounds.length ? '' : `<section class="box"><h2>Inga frågor än</h2><p>Bygg frågorna i presentationen, så dyker rundorna upp här.</p>
        <a class="pri btnlink" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}&presentation">Bygg quizet</a></section>`}
      <details class="box" id="d-reset"><summary><b>Nollställ</b> <span class="mut">(efter en testkörning)</span></summary>
        <p class="mut">Alla rundor blir "inte öppnade" igen och alla svar och poäng försvinner. Frågorna finns kvar.</p>
        <div class="row">
          <button class="${armed.reset ? 'veto' : 'sec'}" data-act="reset" data-v="0">${armed.reset ? 'Säker? Tryck igen' : 'Nollställ svar och poäng'}</button>
          <button class="${armed.resetall ? 'veto' : 'sec'}" data-act="resetall" data-v="1">${armed.resetall ? 'Säker? Tryck igen' : 'Nollställ och ta bort alla lag'}</button>
        </div></details></div></div>`
    mixer.setSlide(quiz.display?.mode === 'slide' ? quiz.display.slide : null, quiz.display?.mode === 'slide' ? S.deck.slides[slideIdx()] : null)
    document.getElementById('audioslot').append(mixer.panel)
    document.getElementById('camslot').append(cam.panel); cam.update()
    openD.forEach(id => { const d = document.getElementById(id); if (d) d.open = true })
    // Från presentatören: "Nollställ i Kör quiz" öppnar rutan och visar den
    if (location.hash === '#nollstall') {
      history.replaceState(null, '', location.pathname + location.search)
      const d = document.getElementById('d-reset'); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); d.classList.add('flash') }
    }
    document.getElementById('pick').onchange = e => { location.href = `/?vard&quiz=${encodeURIComponent(e.target.value)}` }
    document.getElementById('out').onclick = logout
    QRCode.toDataURL(`${location.origin}/?quiz=${quiz.join_code}`, { margin: 1, width: 280 }).then(u => { const i = document.getElementById('qq'); if (i) i.src = u })
  }

  // Kameran: QR-kod som en telefon skannar, och knappar för att växla storbilden dit och tillbaka.
  // Panelen byggs en gång och flyttas in vid varje omritning, så QR-koden inte ritas om.
  function cameraPanel() {
    const panel = document.createElement('div'); panel.className = 'campanel'; panel.hidden = true
    let connected = false, watching = false
    panel.innerHTML = `<img class="camqr" alt="QR-kod för kameran">
      <div><p><b>Skanna med telefonen</b> (Android eller iPhone) och tryck på Starta. Bilden går direkt till storbildsfönstret, utan ljud.</p>
        <p class="camstatus mut">Ingen telefon ansluten än</p>
        <div class="row camact"></div>
        <p class="mut small">Storbildsfönstret måste vara öppet i den här webbläsaren.</p></div>`
    const status = () => {
      const el = panel.querySelector('.camstatus')
      el.textContent = connected ? 'Telefon ansluten ✓' : 'Ingen telefon ansluten än'
      el.classList.toggle('ok', connected); el.classList.toggle('mut', !connected)
    }
    const update = () => {
      const on = quiz.display?.mode === 'camera'
      if (on) panel.hidden = false
      const back = { lobby: 'QR och lag', slide: 'presentationen', status: 'rundstatus', grading: 'rättningen', reveal: 'avslöjandet', scores: 'ställningen', podium: 'prispallen' }[quiz.display?.back?.mode] || 'QR och lag'
      panel.querySelector('.camact').innerHTML = on
        ? `<button class="pri" data-act="camback">← Tillbaka till ${back}</button><span class="ok">Kameran visas på storbilden</span>`
        : `<button class="pri" data-act="camshow">📷 Visa kameran på storbilden</button>`
      if (!panel.hidden && !watching) {
        watching = true
        QRCode.toDataURL(cameraUrl(quiz.id, quiz.join_code), { margin: 1, width: 280 }).then(u => { panel.querySelector('.camqr').src = u })
        cameraWatch(quiz.id, c => { connected = c; status() })
      }
    }
    return { panel, update, toggle() { panel.hidden = !panel.hidden; update() } }
  }

  // Godkänn appens poängförslag för de svar på en fråga som inte är rättade än
  async function approveQuestion(qid) {
    const q = S.questions.find(x => x.id === qid); if (!q) return 0
    const items = S.teams.map(t => [t, grade(t, q)]).filter(([, g]) => g && !g.graded)
      .map(([t, g]) => ({ team_id: t.id, question_id: q.id, points: suggest(q, g.final, S.facit[q.round_id]?.[q.id]).points }))
    if (!items.length) return 0
    return call('apply_suggestions', { p_round: q.round_id, p_items: items })
  }

  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return
    const id = b.dataset.r, act = b.dataset.act
    if (act === 'bigscreen') { openBigScreen(`/?storbild${quizCode !== 'test' ? '&quiz=' + encodeURIComponent(quizCode) : ''}`, document.getElementById('screenpick')); return }
    if (act === 'camera') { cam.toggle(); return }
    if (act === 'col') {
      const v = b.dataset.v, o = v === 'left' ? 'right' : 'left'
      hide[v] = !hide[v]; if (hide[v]) hide[o] = false   // aldrig båda ihopfällda
      localStorage.setItem('korspalter', JSON.stringify(hide)); render(); return
    }
    if (act === 'camshow' || act === 'camback') {
      b.disabled = true
      const cur = quiz.display || { mode: 'lobby' }
      const d = act === 'camshow' ? { mode: 'camera', back: cur.mode === 'camera' ? cur.back : cur } : (cur.back || { mode: 'lobby' })
      if (d.media) delete d.media   // en gammal video ska inte starta igen när vi kommer tillbaka
      quiz.display = d; render()
      try { await call('set_display', { p_quiz: quiz.id, p_display: d }) } catch {}
      await load(); render(); return
    }
    if (act === 'segcell') {
      const t = S.teams.find(x => x.id === b.dataset.t), q = S.questions.find(x => x.id === b.dataset.q)
      const good = b.dataset.good === '1', mx = q.fields.length, k = b.dataset.k
      const o = segOver(t, q); o[k] = !good; localStorage.setItem(segKey(t, q), JSON.stringify(o))
      const v = Math.max(0, Math.min(mx, Number(b.dataset.cur) + (good ? -1 : 1)))
      b.disabled = true
      try { await call('set_points', { p_team: t.id, p_question: q.id, p_points: v }) } catch {}
      await load(); render(); return
    }
    if (act === 'hflag') {
      if (b.dataset.v === 'reset' && !armed['f' + b.dataset.t]) { armed['f' + b.dataset.t] = true; b.textContent = 'Säker? ↺'; setTimeout(() => { armed['f' + b.dataset.t] = false; render() }, 3000); return }
      armed['f' + b.dataset.t] = false
      b.disabled = true
      try { await call('host_flag', { p_team: b.dataset.t, p_action: b.dataset.v }) } catch {}
      await load(); render(); return
    }
    if (act === 'unlock') { unlocked[b.dataset.q] = true; render(); return }
    if (act === 'relock') { delete unlocked[b.dataset.q]; render(); return }
    if (act === 'slide') { b.disabled = true; try { await showSlide(+b.dataset.n) } catch {} ; return }
    if (act === 'display' && b.dataset.m === 'slide') {
      await loadDeck()
      if (!S.deck.slides.length) { toast('Presentationen är tom. Tryck på "Redigera presentationen" först.'); return }
      const i = Math.max(0, S.deck.slides.findIndex(s => s.id === sessionStorage.getItem(slideKey)))
      try { await showSlide(i) } catch {}
      return
    }
    if (act === 'reset' || act === 'resetall') {
      if (!armed[act]) { armed[act] = true; render(); setTimeout(() => { armed[act] = false; render() }, 4000); return }
      armed[act] = false
      try { await call('reset_quiz', { p_quiz: quiz.id, p_teams: act === 'resetall' }); S.facit = {}; toast('Quizet är nollställt') } catch {}
      await load(); render(); return
    }
    if (['pt', 'accept', 'reveal', 'display'].includes(act)) {
      b.disabled = true
      try {
        if (act === 'pt') await call('set_points', { p_team: b.dataset.t, p_question: b.dataset.q, p_points: Number(b.dataset.v) })
        if (act === 'reveal') {
          // Avslöja = godkänn appens förslag för frågans orättade svar, sedan visa
          const n = await approveQuestion(b.dataset.q)
          await call('set_display', { p_quiz: quiz.id, p_display: { mode: 'reveal', question: b.dataset.q } })
          if (n) toast(`${n} svar godkända och avslöjade`)
        }
        if (act === 'display') {
          const open = S.rounds.find(r => r.status === 'open') || [...S.rounds].reverse().find(r => r.status !== 'draft')
          await call('set_display', { p_quiz: quiz.id, p_display: { mode: b.dataset.m, round: open?.id } })
        }
        if (act === 'accept') toast(`${await approveQuestion(b.dataset.q)} svar godkända`)
      } catch {}
      await load(); render()
      return
    }
    if (act === 'close' && !armed[id]) {
      armed[id] = true; render()
      setTimeout(() => { armed[id] = false; render() }, 4000)
      return
    }
    armed[id] = false
    b.disabled = true
    try {
      await call('set_round_status', { p_round: id, p_status: b.dataset.act === 'open' ? 'open' : 'closed' })
      toast(b.dataset.act === 'open' ? 'Rundan är öppen' : 'Rundan är stängd')
    } catch {}
    await load(); render()
  })

  // Live: ladda om när något händer, men högst några gånger i sekunden
  let t
  const soon = () => { clearTimeout(t); t = setTimeout(async () => { await load(); render() }, 250) }
  sb.channel('vard')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'answers' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${quiz.id}` }, soon)
    .subscribe()

  // Bläddra med piltangenterna eller en klicker när presentationen visas
  document.addEventListener('keydown', e => {
    if (quiz.display?.mode !== 'slide' || e.target.closest('input, textarea, select') || (e.key === ' ' && e.target.closest('button'))) return
    const i = slideIdx()
    if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); if (i < S.deck.slides.length - 1) showSlide(i + 1).catch(() => {}) }
    if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); if (i > 0) showSlide(i - 1).catch(() => {}) }
  })
  // Piltangenter och klicker i storbildsfönstret bläddrar också (fönstret är öppnat härifrån)
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.data?.type !== 'storbild-nav' || quiz.display?.mode !== 'slide') return
    const i = slideIdx() + (e.data.dir > 0 ? 1 : -1)
    if (i >= 0 && i < S.deck.slides.length) showSlide(i).catch(() => {})
  })
  keepAwake()
  document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible') { await loadDeck(); render() } })

  await Promise.all([load(), loadDeck()]); render()
}
