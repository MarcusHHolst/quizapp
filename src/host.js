// Värdvyn för Marcus och Simon: logga in, öppna och stäng rundor, följ lagen live.
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc, nice, toast, call } from './ui.js'
import { suggest, fx, show, lines, linesTxt, isSeg, isOrd, isSld, isPin, isBrain, isBuzz, maxPoints, sldFmt } from './grade.js'
import { hasParts, isAllOrd, marksOf, marksPoints, nextMark, markCls, markSign, markWord, brainMissing } from './facit.js'
import { fetchBuzz, listenBuzz, buzzInfo, fmtMs, buzzSuggest, buzzTextOk, SOUND_NAMES } from './buzz.js'
import { pinBoardHTML } from './qcards.js'
import { flagSVG } from './flag.js'
import { listQuizzes } from './editor.js'
import { slideHTML, audioClips, imageUrls, preload, quizFromDeck, applyBinds } from './slides.js'
import { snapshot, diffOps } from './deckops.js'
import { numberQuestions, slideNumbers, stripNo } from './numbers.js'
import { createMixer } from './audio.js'
import { openBigScreen, bigScreenOpen, keepAwake } from './screen.js'
import { createControl, createRemoteMixer, devicePanel, layoutNow, followPointer, coarse, savedRemote, forgetRemote } from './control.js'
import { cameraWatch, cameraUrl } from './camera.js'
import { fetchTimers, timerState, secsLeft, fmtSecs } from './timer.js'

export async function hostApp(app, quizCode) {
  const { data: { session } } = await sb.auth.getSession()
  // En kopplad platta har inget värdkonto, men får styra just sitt quiz (se control.js)
  if (session?.user.is_anonymous) {
    const saved = savedRemote(), has = new URLSearchParams(location.search).has('quiz')
    if (!has && saved) { location.replace(`/?vard&quiz=${encodeURIComponent(saved.quiz)}`); return }
    const { data: device, error } = await sb.rpc('my_control', { p_quiz_code: quizCode })
    if (device) return hostView(app, quizCode, session.user, device)
    if (saved?.quiz === quizCode) {
      if (error) { app.innerHTML = `<h1>Ingen kontakt</h1><p>Det gick inte att nå quizet just nu.</p><button class="pri" id="again">Försök igen</button>`; document.getElementById('again').onclick = () => location.reload(); return }
      forgetRemote(); location.replace('/?fjarr&slut'); return
    }
  }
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
    <div id="msg"></div>
    <p class="mut">Ska du bara styra kvällens quiz från en platta eller mobil? <a class="link" href="/?fjarr">Koppla den med en kod från datorn</a></p>`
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
async function hostView(app, quizCode, user, device = null) {
  const S = { quiz: null, rounds: [], teams: [], members: [], questions: [], answers: [], votes: [], grades: [], facit: {}, deck: { slides: [] }, timers: [], toff: 0, buzz: null }
  const armed = {}   // "Säker?"-läge på stäng-knappen
  // Två spalter: vänster styr storbilden, höger är svar och rättning. Var och en går att fälla ihop.
  const hide = JSON.parse(localStorage.getItem('korspalter') || '{}')
  document.body.classList.add('kor')
  followPointer()
  const pane = { mob: sessionStorage.getItem('kor-flik') || 'pres', pad: sessionStorage.getItem('kor-hoger') || 'ratt' }   // vald flik på mobil och platta
  const unlocked = {}  // frågor som värden har låst upp för att ändra rättningen
  const quizzes = device ? [] : await listQuizzes()
  // Video-knapparna skickar play/paus/börja om till storbilden via samma läge som slajden
  // Volymen följer med varje kommando, och skickas också när man drar i volymreglaget
  // (högst några gånger i sekunden, så att storbilden inte översköljs)
  const sendMedia = (i, cmd) => {
    if (quiz.display?.mode !== 'slide') return
    const d = { mode: 'slide', slide: quiz.display.slide, media: { slide: quiz.display.slide, i, cmd, ...(Number.isFinite(mixer().volume) ? { vol: mixer().volume } : {}), n: Date.now() } }
    quiz.display = d
    call('set_display', { p_quiz: quiz.id, p_display: d }).catch(() => {})
  }
  let volTimer = null, volAt = 0
  const sendVol = () => {
    clearTimeout(volTimer)
    const wait = Math.max(0, 300 - (Date.now() - volAt))
    volTimer = setTimeout(() => {
      volAt = Date.now()
      if (S.deck.slides[slideIdx()]?.items?.some(it => it.type === 'video')) sendMedia(-1, 'vol')
    }, wait)
  }
  let renderLater = false
  const local = createMixer({
    onVideo: sendMedia,
    onVolume: sendVol,
    onRelease: () => { if (renderLater) { renderLater = false; render() } },
    onState: slow => shareAudio(slow)
  })
  // Ljudet spelas från datorn. En platta visar samma knappar men skickar trycken dit.
  // En värd som är inloggad på en platta utan att någon dator är igång spelar ljudet själv, som förut.
  const remote = createRemoteMixer({ player: () => ctl.player(), send: m => ctl.send(m), onVideo: sendMedia })
  const mixer = () => device || (coarse() && ctl.player()) ? remote : local
  let localDeck = null
  function loadAudio() {
    remote.load(audioClips(S.deck))
    if (mixer() === local && localDeck !== S.deck) { localDeck = S.deck; local.load(S.deck) }   // plattan laddar inte ner ljudfilerna
  }
  // Tidslinjen skickas en gång i sekunden, men play, paus och volym direkt
  let audT = null, audSlow = false, audAt = 0
  function shareAudio(slow = false) {
    if (device || coarse() || (audT && (slow || !audSlow))) return
    clearTimeout(audT); audSlow = slow
    audT = setTimeout(() => { audT = null; audAt = Date.now(); ctl.send({ type: 'state', audio: local.state() }) }, slow ? Math.max(60, 1000 - (Date.now() - audAt)) : 60)
  }

  const { data: quiz } = await sb.from('quizzes').select('id, title, join_code, display, reactions_on, test_mode').eq('join_code', quizCode).maybeSingle()
  if (!quiz) { app.innerHTML = `${hostTabs('kor')}<h1>Hittar inget quiz med koden ${esc(quizCode)}</h1><a class="link" href="/?vard">Till Mina quiz</a>`; return }
  const cam = cameraPanel()
  S.quiz = quiz
  // Rummet där enheterna hittar varandra, och panelen där en platta kopplas
  const ctl = createControl({
    me: { kind: device || coarse() ? 'fjarr' : 'dator', device: device?.id || null, big: false },
    onPeers: () => { showDevices(); if (S.ready) { loadAudio(); render() } },
    onMsg: m => {
      if (m.type === 'ask') { if (!device && !coarse()) shareAudio(); if (S.ready && quiz.display?.mode !== 'slide') ctl.send({ type: 'prep', to: m.from, id: sessionStorage.getItem(slideKey) }) }
      if (m.type === 'state' && m.from === ctl.player()?.tab) remote.setState(m.audio)
      if (m.type === 'audio' && !device) local.command(m)
      if (m.type === 'prep' && m.id && m.id !== sessionStorage.getItem(slideKey)) { sessionStorage.setItem(slideKey, m.id); if (S.ready) render() }
      if (m.type === 'cancelled') sessionStorage.setItem(cancelledKey, JSON.stringify(m.list || []))
      if (m.type === 'noauto') noAuto.add(m.key)
      if (m.type === 'bzclear') clearAuto(m.q)
      if (m.type === 'graded' && S.ready) soon()   // en annan värd har rättat, hämta poängen
    }
  })
  const dev = devicePanel(quiz.id, { full: !device, onChange: async () => { S.remStale = true; await load(); render() } })
  const showDevices = () => dev.set(S.remotes || [], new Set(ctl.peers().map(p => p.device).filter(Boolean)), device?.id)
  // Vilka plattor som är kopplade. Säger databasen nej är just den här plattan bortkopplad.
  async function loadRemotes() {
    const { data, error } = await sb.rpc('host_remotes', { p_quiz: quiz.id })
    if (error) { if (device && /bortkopplad/.test(error.message)) { ctl.leave(); forgetRemote(); location.replace('/?fjarr&slut') } return }
    S.remStale = false; S.remotes = data.list
    ctl.join(data.room); showDevices()
  }
  localStorage.setItem('senaste-quiz', quiz.join_code)

  const unsaved = {}   // rättningar som syns direkt men inte har hunnit sparas än
  const justSaved = {}; let gradeClock = 0   // nyss sparade: en hämtning som började innan får inte visa den gamla poängen
  let sending = 0, sent = 0, showChain = Promise.resolve()   // slajdbyten som är på väg till databasen
  async function load() {
    const before = sent, wasSending = sending, started = ++gradeClock
    const { data: z, error: off } = await sb.from('quizzes').select('display, reactions_on, test_mode').eq('id', quiz.id).single()
    // Tappar enheten nätet behåller vi det som syns, i stället för att allt töms
    S.offline = !!off
    if (off) return
    if (S.remStale !== false) loadRemotes()
    // Ett svar som är äldre än ditt senaste tryck får inte bläddra tillbaka slajden
    if (!sending && !wasSending && before === sent) quiz.display = z?.display || { mode: 'lobby' }
    if (quiz.display.mode === 'slide' && quiz.display.slide) sessionStorage.setItem(slideKey, quiz.display.slide)   // förberedelsen utgår från slajden som senast visades, på alla enheter
    quiz.test_mode = !!z?.test_mode
    quiz.reactions_on = z?.reactions_on !== false
    const [r, t] = await Promise.all([
      sb.from('rounds').select('id, position, title, status').eq('quiz_id', quiz.id).order('position'),
      sb.from('teams').select('id, name, created_at, flag, flag_open, flag_ready').eq('quiz_id', quiz.id).order('created_at')
    ])
    if (r.error || t.error) { S.offline = true; return }
    S.rounds = r.data || []; S.teams = t.data || []
    const rids = S.rounds.map(x => x.id), tids = S.teams.map(x => x.id)
    const q = rids.length ? await sb.from('questions').select('id, round_id, position, kind, label, fields, options, layout, revealed_at').in('round_id', rids).order('position') : { data: [] }
    if (q.error) { S.offline = true; return }
    S.questions = numberQuestions(S.rounds, q.data || [])
    const qids = S.questions.map(x => x.id)
    const [m, a, v, g] = await Promise.all([
      tids.length ? sb.from('members').select('id, team_id, name, joined_at').in('team_id', tids).order('joined_at') : { data: [] },
      qids.length ? sb.from('answers').select('team_id, question_id, vals, locked_at').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('votes').select('team_id, question_id, member_id').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('grades').select('team_id, question_id, final, points, graded, marks').in('question_id', qids) : { data: [] }
    ])
    if (m.error || a.error || v.error || g.error) { S.offline = true; return }
    S.members = m.data || []; S.answers = a.data || []; S.votes = v.data || []; S.grades = g.data || []
    S.grades.forEach(x => { const k = `${x.team_id}:${x.question_id}`; Object.assign(x, justSaved[k]?.at > started ? justSaved[k].v : null, unsaved[k]) })   // klick i rättningen som fortfarande sparas
    const tm = await fetchTimers(quiz.id)
    if (tm) { S.timers = tm.list; S.toff = tm.off }
    S.buzz = await fetchBuzz(quiz.id) || S.buzz
    // Facit hämtas för stängda rundor, och för öppna rundor med snabbhetsfrågor (för rättningen i dragordning)
    for (const r of S.rounds.filter(r => (r.status === 'closed' || (r.status === 'open' && S.questions.some(q => q.round_id === r.id && isBuzz(q)))) && !S.facit[r.id])) {
      const f = await call('host_facit', { p_round: r.id })
      S.facit[r.id] = Object.fromEntries((f || []).map(x => [x.question_id, x.facit]))
    }
  }

  // Presentationen hämtas när sidan öppnas och när du kommer tillbaka från redigeraren.
  // Alla bilder laddas i förväg, så storbilden (i samma webbläsare) visar dem direkt.
  async function loadDeck() {
    try { S.deck = await call('get_presentation', { p_quiz: quiz.id }) || { slides: [] } } catch { return }   // tappat nät: behåll presentationen som redan är hämtad
    // En presentation från tiden före den löpande numreringen: räkna om numren och spara dem en gång
    if (!device && S.deck.quizInSlides && S.deck.slides?.length) {
      const before = snapshot(S.deck)
      quizFromDeck(S.deck); applyBinds(S.deck)
      const ops = diffOps(before, S.deck)
      if (ops.length) call('patch_presentation', { p_quiz: quiz.id, p_ops: ops }).catch(() => {})
    }
    S.nrs = slideNumbers(S.deck)
    preload(imageUrls(S.deck))
    loadAudio()
  }
  const slideKey = `bild-${quiz.id}`
  const slideIdx = () => quiz.display?.mode === 'slide' ? S.deck.slides.findIndex(s => s.id === quiz.display.slide) : -1
  // Förberedelsen: slajden som visas när du trycker på Presentation. Medan storbilden visar
  // presentationen är det samma slajd som syns; annars kan du bläddra i den i lugn och ro.
  const prepIdx = () => Math.max(0, S.deck.slides.findIndex(s => s.id === sessionStorage.getItem(slideKey)))
  function setPrep(i) {
    const s = S.deck.slides[i]; if (!s) return
    sessionStorage.setItem(slideKey, s.id); render()
    ctl.send({ type: 'prep', id: s.id })
  }
  async function showSlide(i) {
    const s = S.deck.slides[i]; if (!s) return
    sessionStorage.setItem(slideKey, s.id)
    quiz.display = { mode: 'slide', slide: s.id }; render()   // svara direkt i värdvyn, databasen hinner ikapp
    // Ett byte i taget, så att snabba tryck på ett segt nät aldrig kommer fram i fel ordning
    sending++; const nr = ++sent
    let ok = true
    await (showChain = showChain.then(async () => {
      if (nr !== sent) return   // du har redan bläddrat vidare
      try { await call('set_display', { p_quiz: quiz.id, p_display: { mode: 'slide', slide: s.id } }) } catch { ok = false }
    }))
    sending--
    if (!ok) { await load(); render(); return }   // slajden kom aldrig fram: visa det som faktiskt syns på storbilden
    if (quiz.display?.slide === s.id) await afterShow(s)   // har du redan bläddrat vidare ska den här frågan inte öppnas
  }

  // När en slajd faktiskt syns på storbilden: öppna rundan om den inte är öppnad än,
  // och starta frågans timer om den har en. Inget av det händer medan du bara förbereder.
  // Slajden och frågan hittar varandra genom det löpande numret.
  const roundNear = s => { const q = s && S.questions.find(q => q.nr === S.nrs?.[s.id]); return q ? S.rounds.find(r => r.id === q.round_id) : null }
  const roundOf = s => s && s.kind !== 'slide' ? roundNear(s) : null
  const questionOf = s => s?.kind === 'question' ? S.questions.find(q => q.nr === S.nrs?.[s.id]) || null : null
  const thing = r => r?.solo ? 'frågan' : 'rundan'   // en ensam fråga öppnas och stängs som "frågan"
  const cancelledKey = `timer-avbruten-${quiz.id}`
  const cancelled = () => JSON.parse(sessionStorage.getItem(cancelledKey) || '[]')
  const setCancelled = list => { sessionStorage.setItem(cancelledKey, JSON.stringify(list)); ctl.send({ type: 'cancelled', list }) }
  const timerOf = id => S.timers.find(t => t.q === id && timerState(t))
  async function afterShow(s) {
    const r = roundOf(s); if (!r) return
    let changed = false
    try {
      if (r.status === 'draft') {
        const other = S.rounds.find(x => x.status === 'open')
        if (other) { toast(`${other.name} är fortfarande öppen. Stäng den, så öppnas ${r.name} av sig själv.`); return }
        await call('set_round_status', { p_round: r.id, p_status: 'open' })
        r.status = 'open'; changed = true
        toast(`${r.name} öppnades när den syntes på storbilden`)
      }
      const q = questionOf(s)
      if (q && r.status === 'open' && Number(s.timer) > 0 && !timerOf(q.id) && !cancelled().includes(q.id)) {
        await call('start_timer', { p_question: q.id, p_secs: Number(s.timer) }); changed = true
      }
    } catch {}
    if (changed) { await load(); render() }
  }

  // Timrarna som går eller är pausade, med knappar. Syns oavsett vad storbilden visar.
  const qName = q => { const r = S.rounds.find(x => x.id === q.round_id); return !r || r.solo ? `Fråga ${q.nr}` : `${r.title}, fråga ${q.nr}` }
  function timerStrip() {
    const live = S.timers.filter(t => ['run', 'pause'].includes(timerState(t)))
    return live.map(t => {
      const q = S.questions.find(x => x.id === t.q); if (!q) return ''
      const run = timerState(t) === 'run'
      return `<div class="tstrip${run ? '' : ' paused'}"><span>⏱️ <b class="tleft" data-q="${t.q}">${fmtSecs(secsLeft(t, S.toff))}</b> <span class="mut">${run ? '' : 'pausad · '}${esc(qName(q))}</span></span>
        <span class="row">${run ? `<button class="sec small" data-act="tmr" data-v="pause" data-q="${t.q}">⏸ Pausa</button>` : `<button class="pri small" data-act="tmr" data-v="resume" data-q="${t.q}">▶ Fortsätt</button>`}
          <button class="sec small" data-act="tmr" data-v="add" data-q="${t.q}">+15 s</button>
          <button class="${armed['tc' + t.q] ? 'veto' : 'link'} small" data-act="tmr" data-v="cancel" data-q="${t.q}">${armed['tc' + t.q] ? 'Säker? Tryck igen' : '✕ Avbryt timern'}</button></span></div>`
    }).join('')
  }
  // Timern för frågan på en slajd: starta för hand, eller visa att tiden är ute
  function slideTimer(s, prep) {
    const q = questionOf(s); if (!q) return ''
    const t = timerOf(q.id), st = timerState(t), secs = Number(s.timer) || 0
    if (st === 'done') return '<span class="mut">⏱️ Tiden är ute. Svaren på frågan är låsta.</span>'
    if (st) return ''   // syns i timerraden ovanför
    const r = roundOf(s)
    if (r?.status !== 'open' || prep) return secs ? `<span class="mut">⏱️ Timer ${fmtSecs(secs)}, startar när frågan visas på storbilden</span>` : ''
    return `<button class="sec small" data-act="tstart" data-q="${q.id}" data-s="${secs || 60}">⏱️ Starta timern (${fmtSecs(secs || 60)})</button>`
  }

  // Snabbhetsfrågan: släpp spaken, se kön och tryck Rätt eller Fel på laget som har turen
  const teamName = id => S.teams.find(t => t.id === id)?.name || 'Ett lag'
  function buzzPanel(q) {
    const B = buzzInfo(S.buzz, q.id), write = q.layout.buzz.mode === 'write', facit = S.facit[q.round_id]?.[q.id]
    const ansOf = id => S.answers.find(a => a.team_id === id && a.question_id === q.id)
    const row = (x, i) => {
      const a = ansOf(x.team_id), txt = write ? (a?.locked_at ? a.vals?.[0] || '' : '') : ''
      return `<li class="${x === B.turn ? 'turn' : ''}${x.result ? ' ' + x.result : ''}"><span class="bzn">${i + 1}</span><span class="bzt">${esc(teamName(x.team_id))}${txt ? ` <span class="mut">“${esc(txt)}”</span>` : ''}</span>
        <span class="bzms">${fmtMs(x.ms)}</span><span class="bzres">${x.result === 'right' ? '✅' : x.result === 'wrong' ? '❌' : x === B.turn ? '👉' : ''}</span></li>` }
    const auto = write && B.turn && autoAt[`${q.id}:${B.turn.team_id}`] && !noAuto.has(`${q.id}:${B.turn.team_id}`)
    return `<div class="bzpanel">
      <div class="bzhead"><b>⚡ Snabbhetsfråga</b> <span class="mut">${write ? '✍️ Skriv först' : '🗣️ Ropa ut'}${facit?.[0] ? ` · Facit: <b>${esc(facit[0])}</b>` : ''}</span></div>
      ${!B.open ? `<button class="pri bzbig" data-act="bzrel" data-q="${q.id}">⚡ Släpp spaken</button>
          <p class="mut small">Spaken är låst. Släpp den när ni har läst frågan, då kan kaptenerna dra.</p>`
        : `<p class="bzstate">${B.right ? `✅ <b>${esc(teamName(B.right.team_id))}</b> svarade rätt. Frågan är avgjord.`
          : B.turn ? `👉 <b>${esc(teamName(B.turn.team_id))}</b> har turen${auto ? ' · appen kollar svaret…' : ''}`
          : B.queue.length ? 'Alla i kön har svarat fel. Spaken är fri för resten av lagen.' : '⚡ Spaken är fri. Väntar på första draget…'}</p>
          ${B.queue.length ? `<ol class="bqueue host">${B.queue.map(row).join('')}</ol>` : ''}
          ${B.turn ? `<div class="row bzjudge"><button class="bzok" data-act="bzjudge" data-q="${q.id}" data-t="${B.turn.team_id}" data-v="right">✅ Rätt</button>
            <button class="bzno" data-act="bzjudge" data-q="${q.id}" data-t="${B.turn.team_id}" data-v="wrong">❌ Fel</button></div>` : ''}
          <div class="row">${B.last ? `<button class="link small" data-act="bzundo" data-q="${q.id}">↩ Ångra senaste ${B.last.result === 'right' ? 'Rätt' : 'Fel'}</button>` : ''}
            <button class="${armed['bz' + q.id] ? 'veto' : 'link'} small" data-act="bzreset" data-q="${q.id}">${armed['bz' + q.id] ? 'Säker? Kön töms' : '♻️ Lås spaken och töm kön'}</button></div>`}
      <p class="mut small">Lagens ljud: ${S.teams.map((t, i) => `${esc(t.name)} ${SOUND_NAMES[i % SOUND_NAMES.length].toLowerCase()}`).join(' · ') || 'inga lag än'}</p></div>`
  }
  // Skriv först: appen rättar laget som har turen, en liten stund efter att det blev dess tur
  // (så att storbilden hinner visa flaggan). Ångrar ni ett beslut rättar appen inte det laget igen.
  const autoAt = {}, noAuto = new Set()
  function clearAuto(qid) {
    Object.keys(autoAt).filter(k => k.startsWith(qid)).forEach(k => { clearTimeout(autoAt[k]); delete autoAt[k] })
    ;[...noAuto].filter(k => k.startsWith(qid)).forEach(k => noAuto.delete(k))
  }
  const stopAuto = key => { noAuto.add(key); ctl.send({ type: 'noauto', key }) }
  function autoJudge() {
    if (!ctl.leads()) return   // datorn sköter det när flera enheter är igång
    for (const q of S.questions.filter(q => isBuzz(q) && q.layout.buzz.mode === 'write' && S.rounds.find(r => r.id === q.round_id)?.status === 'open')) {
      const B = buzzInfo(S.buzz, q.id), facit = S.facit[q.round_id]?.[q.id]
      if (!B.turn || !facit) continue
      const key = `${q.id}:${B.turn.team_id}`
      if (autoAt[key] || noAuto.has(key)) continue
      const a = S.answers.find(x => x.team_id === B.turn.team_id && x.question_id === q.id)
      if (!a?.locked_at) continue
      const ok = buzzTextOk(a.vals, facit), team = B.turn.team_id
      autoAt[key] = setTimeout(async () => {
        if (noAuto.has(key) || buzzInfo(S.buzz, q.id).turn?.team_id !== team) { delete autoAt[key]; return }
        try { await call('buzz_judge', { p_question: q.id, p_team: team, p_result: ok ? 'right' : 'wrong' }) } catch {}
        await load(); render()
      }, 2500)
    }
  }

  // En ensam fråga stängs av sig själv när timern har tagit slut. Den är redan låst då, så inget svar går förlorat.
  // Undantag: på en snabbhetsfråga väntar vi tills laget som har turen är bedömt, och en fråga som ni har
  // öppnat igen (den har redan rättningsrader) stänger ni själva. Visar storbilden t.ex. ställningen väntar vi,
  // så att den inte byts ut.
  let closing = false
  async function autoClose() {
    if (closing || !ctl.leads() || !['slide', 'camera', 'status'].includes(quiz.display?.mode)) return
    const r = S.rounds.find(r => {
      const q = r.solo && r.status === 'open' && S.questions.find(q => q.round_id === r.id)
      return q && timerState(timerOf(q.id)) === 'done' && !S.grades.some(g => g.question_id === q.id) && !(isBuzz(q) && buzzInfo(S.buzz, q.id).turn)
    })
    if (!r) return
    closing = true
    try {
      await call('set_round_status', { p_round: r.id, p_status: 'closed' })
      toast(`Tiden är ute. ${r.name} är stängd.`)
      await load(); render()
      // Har ni redan bläddrat vidare öppnas nästa fråga nu
      if (quiz.display?.mode === 'slide') await afterShow(S.deck.slides[slideIdx()])
    } catch {} finally { closing = false }
  }

  function roundInfo(s, prep) {
    const r = roundNear(s)
    if (!r) return ''
    const other = S.rounds.find(x => x.status === 'open' && x.id !== r.id)
    return `<div class="rnow"><span>${s.kind === 'question' && !r.solo ? `<b>Fråga ${questionOf(s).nr}</b> i ` : ''}<b>${esc(r.name)}</b> · ${{ draft: 'inte öppnad', open: 'öppen, lagen svarar', closed: 'stängd' }[r.status]}</span>
        ${slideTimer(s, prep)}
        ${!prep && r.status === 'open' && isBuzz(questionOf(s)) ? buzzPanel(questionOf(s)) : ''}
        ${r.status === 'draft' && other ? `<span class="msg">${esc(other.name)} är fortfarande öppen. Stäng den, så öppnas ${esc(r.name)} ${prep ? 'när den visas' : 'direkt'}.</span>
            <button class="${armed[other.id] ? 'veto' : 'sec'} small" data-act="close" data-r="${other.id}">${armed[other.id] ? 'Säker? Tryck igen för att stänga' : `Stäng ${esc(other.name)}`}</button>`
        : r.status === 'draft' ? `<button class="pri small" data-act="open" data-r="${r.id}">Öppna ${thing(r)}</button>`
        : r.status === 'open' ? `<button class="${armed[r.id] ? 'veto' : 'sec'} small" data-act="close" data-r="${r.id}">${armed[r.id] ? 'Säker? Tryck igen för att stänga' : `Stäng ${thing(r)}`}</button>` : ''}</div>`
  }

  const MODE_TXT = { lobby: 'QR och lag', slide: 'presentationen', status: 'rundstatus', grading: 'att värdarna rättar', reveal: 'ett avslöjande', scores: 'ställningen', podium: 'prispallen', camera: 'kameran' }
  function slideNav() {
    if (quiz.display?.mode !== 'slide') return prepNav()
    const i = slideIdx(), n = S.deck.slides.length, s = S.deck.slides[i], next = S.deck.slides[i + 1]
    return `<div class="row revnav">
        <button class="sec" data-act="slide" data-n="${i - 1}" ${i > 0 ? '' : 'disabled'}>← Förra slajden</button>
        <button class="veto" disabled>Slajd ${i + 1} av ${n}</button>
        <button class="pri" data-act="slide" data-n="${i + 1}" ${i < n - 1 ? '' : 'disabled'}>Nästa slajd →</button></div>
      ${roundInfo(s)}
      <div id="audioslot"></div>
      ${s?.notes?.trim() ? `<div class="hostnotes"><b>🗒️ Anteckningar</b><br>${esc(s.notes)}</div>` : ''}
      <div class="pnow"><div class="pframe live"><span class="ftag">● PÅ STORBILDEN</span>${slideHTML(s)}</div>
        <div class="pframe"><span class="ftag plain">${next ? 'Slajden efter' : 'Sista slajden'}</span>${next ? slideHTML(next) : ''}</div></div>
      <p class="mut hint">Piltangenterna (eller en presentationsklicker) bläddrar också.</p>`
  }
  // Storbilden visar något annat än presentationen: bläddra fram nästa slajd utan att storbilden ändras
  function prepNav() {
    const n = S.deck.slides.length; if (!n) return ''
    const i = prepIdx(), s = S.deck.slides[i], now = MODE_TXT[quiz.display?.mode] || ''
    return `<div class="prep">
      <p class="prephead"><b>Förbered presentationen</b> <span class="mut">Bläddra fram det du vill visa sen. Storbilden ändras inte förrän du trycker på Presentation.</span></p>
      <div class="row revnav">
        <button class="sec" data-act="prep" data-n="${i - 1}" ${i > 0 ? '' : 'disabled'}>← Förra</button>
        <button class="sec" disabled>Slajd ${i + 1} av ${n}</button>
        <button class="sec" data-act="prep" data-n="${i + 1}" ${i < n - 1 ? '' : 'disabled'}>Nästa →</button></div>
      ${roundInfo(s, true)}
      <div class="pnow"><div class="pframe live txt"><span class="ftag">● PÅ STORBILDEN</span><div class="ptxt">${esc(now[0]?.toUpperCase() + now.slice(1))}</div></div>
        <div class="pframe next"><span class="ftag">NÄSTA · visas när du trycker Presentation</span>${slideHTML(s)}</div></div>
      ${s?.notes?.trim() ? `<div class="hostnotes"><b>🗒️ Anteckningar för nästa slajd</b><br>${esc(s.notes)}</div>` : ''}
      <div class="row revnav"><button class="pri" data-act="display" data-m="slide">▶ Visa slajd ${i + 1} på storbilden</button></div>
      <p class="mut hint">Piltangenterna och klickern bläddrar i förberedelsen nu. Ljud och video startar först när slajden visas.</p></div>`
  }

  const fx2 = v => String(Number(v)).replace('.', ',')
  const grade = (t, q) => S.grades.find(x => x.team_id === t.id && x.question_id === q.id)
  const total = t => S.grades.filter(g => g.team_id === t.id && g.graded).reduce((s, g) => s + Number(g.points), 0)

  // Frågorna i stängda rundor, i ordning, för att bläddra vid avslöjandet
  const revealable = () => S.rounds.filter(r => r.status === 'closed').flatMap(r => S.questions.filter(q => q.round_id === r.id))
  function revNav() {
    const list = revealable(), cur = quiz.display?.mode === 'reveal' ? list.findIndex(q => q.id === quiz.display.question) : -1
    if (!list.length) return ''
    const lbl = q => { const r = S.rounds.find(x => x.id === q.round_id); return r.solo ? r.name : `${r.title}, F${q.nr}` }
    if (cur < 0) return `<div class="row revnav"><button class="sec" data-act="reveal" data-q="${list[0].id}">Börja avslöja: ${esc(lbl(list[0]))}</button></div>`
    return `<div class="row revnav">
      <button class="sec" data-act="reveal" data-q="${list[cur - 1]?.id || ''}" ${cur > 0 ? '' : 'disabled'}>← Förra frågan</button>
      <button class="veto" disabled>Visar ${esc(lbl(list[cur]))}</button>
      <button class="pri" data-act="reveal" data-q="${list[cur + 1]?.id || ''}" ${cur < list.length - 1 ? '' : 'disabled'}>Nästa fråga →</button></div>`
  }

  const allGraded = q => S.teams.every(t => grade(t, q)?.graded)
  const done = q => !!q.revealed_at && allGraded(q)

  // En fråga med facit och alla lagens svar. Används i datorns lista och i plattans "en fråga i taget".
  function gradeBody(r, q) {
    const facit = S.facit[r.id]?.[q.id]
    const mx = isBrain(q) ? maxPoints(q, facit) : q.kind === 'text' && !isPin(q) ? q.fields.length : 1, steps = []
    for (let x = 0; x <= mx; x += 0.5) steps.push(x)
    const locked = done(q) && !unlocked[q.id], big = layoutNow() !== 'desk'   // big = platta eller mobil: större knappar
    const facitTxt = facit == null ? '?' : q.kind === 'mc' ? facit : isPin(q) ? `punkten på bilden (gröna ringen ${fx2(facit[2])} %, gula ${fx2(facit[3])} % av bredden)` : isSld(q) ? `${sldFmt(q.layout, facit[0])} (±${sldFmt(q.layout, facit[1], true)} hel poäng, ±${sldFmt(q.layout, facit[2], true)} halv)` : q.layout ? linesTxt(q.layout, facit, big ? '\n' : '  ') : facit.join(' · ')
    const body = `
      <p${big && facitTxt.includes('\n') ? ' class="flines"' : ''}>Facit: <b>${esc(facitTxt)}</b></p>
      ${isPin(q) && facit ? `<div class="pingrade">${pinBoardHTML(q.layout, facit, S.teams.map(t => { const f = grade(t, q)?.final; return { label: t.name, x: f?.[0], y: f?.[1] } }))}</div>` : ''}
      ${S.teams.map(t => {
        const g = grade(t, q), s = sugg(q, t, g, facit)
        const cur = g?.graded ? Number(g.points) : null
        if (isBuzz(q)) return buzzGrade(q, t, g, s, cur, locked, big)
        if (isSeg(q)) return segGrade(q, t, g, s, cur, mx, locked)
        if (isBrain(q)) return brainGrade(q, t, g, s, cur, mx, locked, facit || [])
        const parts = hasParts(q) && !isAllOrd(q) && g?.final?.some(x => String(x).trim())
        return `<div class="gr"><div><b>${esc(t.name)}</b>${parts ? partGrade(q, t, g, facit, locked) : `<div>${esc(show(q, g?.final ?? null))}</div>`}
            <small>${g?.graded ? 'Rättat' : `Förslag: ${fx(s.points)} p`}${s.note && s.note !== 'Blankt' ? ' · ' + esc(s.note) : ''}</small></div>
          ${big && mx > 2 ? halfBtns(q, t, g, cur ?? s.points, mx, locked, true) : `<div class="pts">${steps.map(x => `<button class="${x === cur ? 'on' : ''}${!g?.graded && x === s.points ? ' sug' : ''}" data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${x}" aria-label="${fx(x)} poäng" ${locked ? 'disabled' : ''}>${fx(x)}</button>`).join('')}</div>`}</div>`
      }).join('')}`
    return { facitTxt, body }
  }

  // Rättningen av en stängd runda
  function grading(r, qs) {
    const disp = quiz.display || {}
    const focusId = revealable().find(q => !done(q))?.id   // frågan som är aktuell just nu, en i hela quizet
    const open = qs.map(q => {
      const { facitTxt, body } = gradeBody(r, q)
      const shown = disp.mode === 'reveal' && disp.question === q.id
      const locked = done(q) && !unlocked[q.id]
      const title = `F${q.nr}. ${esc(stripNo(q.label))}`
      const foot = `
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
        <summary><span class="h3">${title}</span><span class="mut"> ✓ Avslöjad · ${esc(facitTxt)}</span></summary>${body}${foot}</details>`
      return `<div class="gq${q.id === focusId ? ' focus' : ''}"><div class="rhead"><h3>${title}</h3></div>${body}${foot}</div>`
    }).join('')
    const left = S.teams.length * qs.length - S.grades.filter(g => g.graded && qs.some(q => q.id === g.question_id)).length
    return `${open}
      ${left ? '' : `<p class="ok">Alla svar ${r.solo ? 'på frågan' : 'i rundan'} är rättade.</p>`}`
  }

  // Rättningsförslaget: på snabbhetsfrågan avgör spaken (Rätt eller Fel), annars appens vanliga förslag
  const sugg = (q, t, g, facit) => isBuzz(q) ? buzzSuggest(q, S.buzz, t.id) : suggest(q, g?.final ?? null, facit)
  // Snabbhetsfrågan: platsen i kön, rätt/fel och en ruta för egna poäng (t.ex. en halv poäng för "nästan")
  function buzzGrade(q, t, g, s, cur, locked, big) {
    const B = buzzInfo(S.buzz, q.id), m = B.queue.find(x => x.team_id === t.id), i = B.queue.indexOf(m) + 1
    const pts = Number(q.layout.buzz.pts) || 1, shown = cur ?? s.points, write = q.layout.buzz.mode === 'write'
    const info = m ? `⚡ ${i}:${i < 3 ? 'a' : 'e'} på spaken (${fmtMs(m.ms)})${m.result === 'right' ? ' · ✅ Rätt' : m.result === 'wrong' ? ' · ❌ Fel' : ' · inte bedömt'}` : 'Drog inte i spaken'
    return `<div class="gr"><div><b>${esc(t.name)}</b><div>${write ? esc(show(q, g?.final ?? null)) + ' · ' : ''}${esc(info)}</div>
        <small>${g?.graded ? 'Rättat' : `Förslag: ${fx(s.points)} p`}${s.note ? ' · ' + esc(s.note) : ''}</small></div>
      <div class="pts">${[...new Set([0, pts])].map(x => `<button class="${x === cur ? 'on' : ''}${!g?.graded && x === s.points ? ' sug' : ''}" data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${x}" aria-label="${fx(x)} poäng" ${locked ? 'disabled' : ''}>${fx(x)}</button>`).join('')}
        ${big ? `</div>${halfBtns(q, t, g, shown, 10, locked)}</div>` : `<label class="ownpts">Egna <input type="number" id="own-${t.id}-${q.id}" data-own="1" data-t="${t.id}" data-q="${q.id}" min="0" max="10" step="0.5" value="${shown}" inputmode="decimal" aria-label="Egna poäng för ${esc(t.name)}" ${locked ? 'disabled' : ''}></label></div></div>`}`
  }

  // Delarna i ett svar (rutor, rader eller förslag) som knappar: ✓ grön = rätt, ½ gul = halvt rätt, ✗ röd = fel.
  // Ett klick byter till nästa: rätt, halvt rätt, fel och tillbaka. Lagens mobiler visar samma färger vid avslöjandet.
  const marks = (q, g, facit) => marksOf(q, g?.final, facit || [], g?.marks)
  const partBtn = (q, t, k, m, text, facitTxt, typo, locked) => `<button class="sgc ${markCls(m)}${typo ? ' typo' : ''}" data-act="part" data-t="${t.id}" data-q="${q.id}" data-k="${k}"
      title="${facitTxt ? `Facit: ${esc(facitTxt)}. ` : ''}Klicka för rätt, halvt rätt eller fel" aria-label="${esc(text)}: ${markWord(m)}. Klicka för att ändra" ${locked ? 'disabled' : ''}><b>${markSign(m)}</b> ${esc(text)}${m < 1 && facitTxt && layoutNow() !== 'desk' ? `<small>${esc(facitTxt)}</small>` : ''}</button>`   // på en platta finns ingen muspekare att hålla över, så facit står i rutan
  const PART_HINT = '<small class="parthint">Tryck på en ruta: ✓ rätt, ½ halvt rätt, ✗ fel.</small>'
  const gradeInfo = (g, s) => `<small>${g?.graded ? 'Rättat' : `Förslag: ${fx(s.points)} p`}${s.note && s.note !== 'Blankt' ? ' · ' + esc(s.note) : ''}</small>`
  // Genväg till noll eller full poäng, bredvid −½ och +½
  const endBtn = (q, t, g, v, locked) => `<button class="gend${g?.graded && Number(g.points) === v ? ' on' : ''}" data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${v}" aria-label="${v ? 'Full' : 'Noll'} poäng" ${locked ? 'disabled' : ''}>${v ? 'Alla' : '0'}</button>`
  const halfBtns = (q, t, g, shown, mx, locked, ends = false) => `<div class="segpts">${ends ? endBtn(q, t, g, 0, locked) : ''}<button data-act="pt" data-t="${t.id}" data-q="${q.id}" data-d="-0.5" data-mx="${mx}" aria-label="Ta bort en halv poäng" ${locked || shown <= 0 ? 'disabled' : ''}>−½</button>
        <b class="${g?.graded ? '' : 'sug'}">${fx(shown)} <small>av ${fx(mx)}</small></b>
        <button data-act="pt" data-t="${t.id}" data-q="${q.id}" data-d="0.5" data-mx="${mx}" aria-label="Lägg till en halv poäng" ${locked || shown >= mx ? 'disabled' : ''}>+½</button>${ends ? endBtn(q, t, g, mx, locked) : ''}</div>`

  // Segment: lagets rutnät
  function segGrade(q, t, g, s, cur, mx, locked) {
    const f = g?.final, nc = q.layout.cols.length, facit = S.facit[q.round_id]?.[q.id] || [], M = f ? marks(q, g, facit) : []
    const grid = f == null || !f.some(Boolean) ? '<div class="mut">Blankt</div>' : `<div class="sgrid c${nc}">${(s.rows || []).map((row, r) => `
      <span class="sgn">${r + 1}${q.layout.any && row.to !== r ? `<small>→${row.to + 1}</small>` : ''}</span>${row.cells.map((c, j) => {
        const k = r * nc + j
        return partBtn(q, t, k, M[k], f[k] || '–', facit[row.to * nc + j], c.ok && !c.exact && M[k] === 1, locked) }).join('')}`).join('')}</div>${locked ? '' : PART_HINT}`
    return `<div class="gr segr"><div><b>${esc(t.name)}</b> ${gradeInfo(g, s)}${grid}</div>
      ${halfBtns(q, t, g, cur ?? s.points, mx, locked)}</div>`
  }

  // Ordning och fritext med flera fält: en knapp per del, och poängknapparna bredvid
  function partGrade(q, t, g, facit, locked) {
    return `<div class="bchips">${marks(q, g, facit).map((m, k) => partBtn(q, t, k, m, isOrd(q) ? `${k + 1}. ${g.final[k] || '–'}` : `${q.fields[k]}: ${g.final[k] || '–'}`, facit?.[k], false, locked)).join('')}</div>${locked ? '' : PART_HINT}`
  }

  // Kasta in: lagets förslag som brickor. När alla rätt i facit är tagna läggs jackpot-bonusen till av sig själv.
  function brainGrade(q, t, g, s, cur, mx, locked, facit) {
    const list = s.list || [], m = s.brain || { of: [] }, M = list.length ? marks(q, g, facit) : []
    const missing = list.length ? brainMissing(list, facit, M) : []
    const chips = !list.length ? '<div class="mut">Blankt</div>' : `<div class="bchips">${list.map((v, i) =>
      partBtn(q, t, i, M[i], v, m.of[i] >= 0 ? facit[m.of[i]] : '', M[i] === 1 && (m.typo || []).includes(i), locked)).join('')}</div>${locked ? '' : PART_HINT}`
    return `<div class="gr segr"><div><b>${esc(t.name)}</b> ${gradeInfo(g, s)}${chips}
        ${missing.length && missing.length < facit.length ? `<small class="mut">Saknas: ${missing.map(esc).join(', ')}</small>` : ''}</div>
      ${halfBtns(q, t, g, cur ?? s.points, mx, locked)}</div>`
  }

  // Spara en rättning. Den syns direkt, och klicken sparas i tur och ordning så att snabba klick aldrig tappas bort.
  let saveChain = Promise.resolve(), saving = 0
  function saveGrade(t, q, points, mk) {
    const g = grade(t, q); if (!g) { toast('Rundan är inte stängd än'); return }
    const key = `${t.id}:${q.id}`, mine = unsaved[key] = { points, graded: true, marks: mk ?? g.marks ?? null }
    Object.assign(g, mine); render()
    saving++
    saveChain = saveChain.then(async () => {
      try {
        if (mk) await call('set_marks', { p_team: t.id, p_question: q.id, p_points: points, p_marks: mk })
        else await call('set_points', { p_team: t.id, p_question: q.id, p_points: points })
        justSaved[key] = { at: ++gradeClock, v: mine }
      } catch {}   // felet visas av call, och load nedan hämtar det som faktiskt är sparat
      if (unsaved[key] === mine) delete unsaved[key]
      if (!--saving) { ctl.send({ type: 'graded' }); await load(); render() }
    })
    return saveChain
  }

  // En öppen runda: vilka lag som har svarat, men inte vad
  const openRound = (r, qs) => `
      <div class="scroll"><table><thead><tr><th>Lag</th>${qs.map(q => `<th>F${q.nr}</th>`).join('')}</tr></thead>
      <tbody>${S.teams.map(t => `<tr><td>${esc(t.name)}</td>${qs.map(q => cell(r, q, t)).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="mut">Svaren är dolda tills ${thing(r)} stängs.</p>
      ${r.status === 'open' ? qs.filter(q => isBuzz(q) && q.id !== questionOf(S.deck.slides[slideIdx()])?.id).map(q => `<p class="mut small">F${q.nr}:</p>${buzzPanel(q)}`).join('') : ''}`

  function cell(r, q, t) {
    if (r.status === 'closed') {
      const f = S.grades.find(x => x.team_id === t.id && x.question_id === q.id)?.final
      if (f == null) return '<td class="mut">Blankt</td>'
      return `<td>${esc(Array.isArray(f) ? f.filter(Boolean).join(' · ') : f)}</td>`
    }
    if (isBuzz(q)) {
      const B = buzzInfo(S.buzz, q.id), m = B.queue.find(x => x.team_id === t.id), i = B.queue.indexOf(m) + 1
      const a = S.answers.find(x => x.team_id === t.id && x.question_id === q.id)
      if (m) return `<td>${i}. ${fmtMs(m.ms)} ${m.result === 'right' ? '✅' : m.result === 'wrong' ? '❌' : ''}</td>`
      return q.layout.buzz.mode === 'write' && a?.locked_at ? '<td class="s-L">Låst</td>' : '<td class="mut">–</td>'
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

  // Värdarna flyttar en person till ett annat lag (deltagarna kan inte byta lag själva)
  function moveBox() {
    if (S.teams.length < 2 || !S.members.length) return ''
    const busy = S.rounds.some(r => r.status === 'open')
    return `<details class="qrd movebox" id="d-move"><summary>↔ Flytta en person till ett annat lag</summary>
      ${busy ? '<p class="mut small">En runda är öppen. Det går att flytta ändå, men personens röster och godkännanden i det gamla laget försvinner.</p>' : ''}
      ${S.teams.map(t => { const ms = S.members.filter(m => m.team_id === t.id); if (!ms.length) return ''
        return `<div class="moveteam"><b>${esc(t.name)}</b>${ms.map(m => `<div class="moverow"><span>${esc(m.name)}</span>
          <select data-mv="${m.id}" aria-label="Flytta ${esc(m.name)} till"><option value="">Flytta till…</option>${S.teams.filter(x => x.id !== t.id).map(x => {
            const n = S.members.filter(y => y.team_id === x.id).length
            return `<option value="${x.id}" ${n >= 5 ? 'disabled' : ''}>${esc(x.name)}${n >= 5 ? ' (fullt)' : ` (${n} pers)`}</option>` }).join('')}</select>
          <button class="${armed['mv' + m.id] ? 'veto' : 'sec'} small" data-act="move" data-m="${m.id}">${armed['mv' + m.id] ? 'Säker? Tryck igen' : 'Flytta'}</button></div>`).join('')}</div>` }).join('')}
      <p class="mut small">Personen hamnar sist i det nya laget och telefonen byter lag av sig själv.</p></details>`
  }
  const moveTo = {}   // vald destination per person, så valet överlever en omritning

  // ---------- Platta och mobil ----------
  // Rättningen visar en fråga i taget. Valet ligger kvar tills du byter själv, så att inget hoppar
  // undan under fingret. Bara när en runda öppnas eller stängs, och frågan du tittar på redan är klar
  // (eller inte öppnad), går den vidare av sig själv.
  let gsel = null, gsig = ''
  const qRound = q => S.rounds.find(r => r.id === q.round_id)
  const gradeList = () => S.rounds.flatMap(r => S.questions.filter(q => q.round_id === r.id))
  function gradeNow() {
    const list = gradeList(), sig = S.rounds.map(r => r.id + r.status).join()
    let q = list.find(x => x.id === gsel)
    if (!q || (sig !== gsig && (qRound(q).status === 'draft' || done(q)))) {
      q = list.find(x => qRound(x).status === 'closed' && !done(x)) || list.find(x => qRound(x).status === 'open')
        || q || list.filter(x => qRound(x).status === 'closed').pop() || list[0]
    }
    gsig = sig; gsel = q?.id || null
    return { list, q, i: list.indexOf(q) }
  }
  function touchGrading() {
    const { list, q, i } = gradeNow()
    if (!q) return { html: '', nav: '' }
    const r = qRound(q), qs = S.questions.filter(x => x.round_id === r.id), disp = quiz.display || {}
    const shown = disp.mode === 'reveal' && disp.question === q.id, fin = r.status === 'closed' && done(q)
    const left = r.status === 'closed' ? S.teams.filter(t => { const g = grade(t, q); return g && !g.graded }).length : 0
    const state = x => { const st = qRound(x).status; return st === 'draft' ? ['draft', 'inte öppnad', ''] : st === 'open' ? ['open', 'öppen', '●'] : done(x) ? ['fin', 'rättad och avslöjad', '✓'] : ['todo', 'att rätta', '✎'] }
    const strip = `<div class="gstrip" data-keep="gstrip" role="group" aria-label="Välj fråga">${list.map((x, n) => { const [c, w, ic] = state(x)
      return `<button class="gq${c}${x === q ? ' on' : ''}${n && x.round_id !== list[n - 1].round_id && !(qRound(x).solo && qRound(list[n - 1]).solo) ? ' gap' : ''}" data-act="gsel" data-q="${x.id}" aria-pressed="${x === q}" aria-label="Fråga ${x.nr}, ${w}"><b>F${x.nr}</b><small>${ic}</small></button>` }).join('')}</div>`
    const again = armed['re' + r.id]
    const card = r.status === 'closed' ? `${gradeBody(r, q).body}
        <div class="row gmore">${left ? `<button class="sec" data-act="accept" data-r="${r.id}" data-q="${q.id}">Godkänn förslagen utan att avslöja (${left})</button>` : '<span class="ok">✓ Alla lag är rättade</span>'}
          ${fin ? unlocked[q.id] ? `<button class="sec" data-act="relock" data-q="${q.id}">🔒 Klar, lås igen</button>` : `<button class="sec" data-act="unlock" data-q="${q.id}">🔓 Lås upp för att ändra</button>` : ''}</div>
        <button class="${again ? 'veto' : 'link'} greopen" data-act="reopen" data-r="${r.id}">${again ? 'Säker? Tryck igen för att öppna' : `Öppna ${thing(r)} igen för lagen`}</button>`
      : r.status === 'open' ? openRound(r, qs)
        : `<p class="mut">${r.solo ? 'Frågan' : 'Rundan'} är inte öppnad än. Den öppnas av sig själv när du visar den på storbilden.</p><button class="sec" data-act="open" data-r="${r.id}">Öppna ${thing(r)} nu</button>`
    const st = { draft: 'Inte öppnad', open: 'Öppen', closed: fin ? 'Klar' : 'Att rätta' }[r.status]
    const scores = S.grades.some(g => g.graded) ? `<details class="box gscore" id="d-stall"><summary><b>Ställning just nu</b></summary><ol>${[...S.teams].sort((a, b) => total(b) - total(a)).map(t => `<li><span>${esc(t.name)}</span><b>${fx(total(t))} p</b></li>`).join('')}</ol></details>` : ''
    const html = `${strip}<section class="gcard" data-gq="${q.id}"><div class="rhead"><h2>F${q.nr}. ${esc(stripNo(q.label))}</h2><span class="badge b-${r.status}">${st}</span></div>
      ${r.solo ? '' : `<p class="mut small">${esc(r.name)}</p>`}${card}</section>${scores}`
    const mid = r.status === 'closed'
      ? shown ? '<button class="veto gmid" disabled>● Visas på storbilden</button>'
        : `<button class="${fin ? 'sec' : 'pri'} gmid" data-act="reveal" data-q="${q.id}">${fin ? 'Visa igen på storbilden' : left ? 'Godkänn och avslöja' : 'Avslöja på storbilden'}</button>`
      : r.status === 'open' ? `<button class="${armed[r.id] ? 'veto' : 'pri'} gmid" data-act="close" data-r="${r.id}">${armed[r.id] ? 'Säker? Tryck igen' : `Stäng ${thing(r)}`}</button>`
        : `<span class="rpos gmid">${i + 1} <small>av ${list.length}</small></span>`
    const step = (d, label, sign) => `<button class="${d > 0 && shown ? 'pri' : 'sec'}" data-act="gsel" data-q="${list[i + d]?.id || ''}" data-v="${d}" aria-label="${label}" ${list[i + d] ? '' : 'disabled'}>${sign}</button>`
    return { html, nav: `<div class="rnav gnav">${step(-1, 'Förra frågan i rättningen', '←')}${mid}${step(1, 'Nästa fråga i rättningen', '→')}</div>` }
  }
  const offlineBar = () => S.offline ? '<p class="conn">📡 Ingen kontakt just nu. Försöker igen…</p>' : ''
  const TABS = [['pres', '🖥️', 'Presentation'], ['ratt', '✓', 'Rättning'], ['lag', '⚓', 'Lag']]
  function touchView(L, { lagBox, rattBox, resetBox }) {
    const G = touchGrading(), ratt = G.html || rattBox
    const mode = quiz.display?.mode, live = mode === 'slide', n = S.deck.slides.length, i = live ? slideIdx() : prepIdx()
    const s = S.deck.slides[i], next = S.deck.slides[i + 1], now = MODE_TXT[mode] || ''
    const toGrade = S.grades.filter(g => !g.graded).length
    const notes = s?.notes?.trim() ? `<div class="hostnotes"><b>🗒️ Anteckningar${live ? '' : ' för nästa slajd'}</b><br>${esc(s.notes)}</div>` : ''
    const frame = (cls, tag, html) => `<div class="pframe ${cls}"><span class="ftag">${tag}</span>${html}</div>`
    const text = t => `<div class="ptxt">${esc(t[0]?.toUpperCase() + t.slice(1))}</div>`
    const head = `<div class="rtop"><b>${esc(quiz.title)}</b><span class="rlive">● ${esc(now)}</span></div>
      ${offlineBar()}${quiz.test_mode ? '<div class="testband">🧪 TESTLÄGE</div>' : ''}`
    const pres = `${timerStrip()}
      <div class="rview" data-swipe>${live
        ? frame('live', '● PÅ STORBILDEN', slideHTML(s)) + (next ? frame('small', 'Nästa', slideHTML(next)) : frame('txt small', 'Nästa', text('sista slajden')))
        : n ? frame('next', 'FÖRBEREDD · syns inte än', slideHTML(s)) + frame('live txt small', '● STORBILDEN', text(now)) : frame('live txt', '● STORBILDEN', text(now))}</div>
      ${n ? roundInfo(s, !live) : ''}
      <div class="rmodes">${[['lobby', 'QR och lag'], ['slide', 'Presentation'], ['status', 'Rundstatus'], ['scores', 'Ställning']].map(([m, l]) =>
        `<button class="${mode === m ? 'veto' : 'sec'}" data-act="display" data-m="${m}" aria-pressed="${mode === m}">${l}</button>`).join('')}
        ${mode === 'camera' ? '<button class="veto" data-act="camback">📷 Stäng kameran</button>' : '<button class="sec" data-act="camshow">📷 Kamera</button>'}
        ${S.rounds.length && S.rounds.every(r => r.status === 'closed') ? `<button class="${mode === 'podium' ? 'veto' : 'sec'}" data-act="display" data-m="podium">🏆 Prispall</button>` : ''}</div>
      ${live ? '' : revNav()}
      <div id="audioslot"></div>`
    const nav = !n ? '' : `<div class="rnav">
      <button class="sec" data-act="${live ? 'slide' : 'prep'}" data-n="${i - 1}" aria-label="Förra slajden" ${i > 0 ? '' : 'disabled'}>←</button>
      ${live ? `<span class="rpos">${i + 1} <small>av ${n}</small></span>` : `<button class="veto rshow" data-act="display" data-m="slide">▶ Visa slajd ${i + 1}</button>`}
      <button class="${live ? 'pri' : 'sec'} rnext" data-act="${live ? 'slide' : 'prep'}" data-n="${i + 1}" aria-label="Nästa slajd" ${i < n - 1 ? '' : 'disabled'}>${live ? 'Nästa ' : ''}→</button></div>`
    const lag = `${lagBox}
      <section class="box"><h2>📱 Enheter som styr</h2>${device ? '' : `<button class="${dev.open ? 'veto' : 'sec'}" data-act="pair">${dev.open ? 'Stäng' : 'Koppla en till'}</button>`}<div id="devslot"></div></section>
      <section class="box"><h2>Kvällen</h2><button class="${quiz.test_mode ? 'testbtn on' : 'sec'}" data-act="testmode" aria-pressed="${!!quiz.test_mode}">🧪 Testläge: ${quiz.test_mode ? 'På' : 'Av'}</button>
        ${device ? '' : `<p><a class="link" href="/?vard">Till Mina quiz</a> · <button class="link" id="out">Logga ut</button></p>`}</section>
      ${resetBox}`
    const badge = toGrade ? ` <span class="rcount" aria-label="${toGrade} svar kvar att rätta">${toGrade}</span>` : ''
    if (L === 'pad') {
      const tab = pane.pad, tabs = [['ratt', 'Rättning'], ['lag', 'Lag'], ['ant', 'Anteckningar']]
      return `<div class="rpad"><div class="rcol">${head}<div class="rscroll" data-keep="pres">${pres}</div>${nav}</div>
        <div class="rcol"><div class="rseg" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-act="pane" data-v="${k}">${l}${k === 'ratt' ? badge : ''}</button>`).join('')}</div>
          <div class="rscroll" data-keep="r-${tab}">${tab === 'lag' ? lag : tab === 'ant' ? notes || '<p class="mut">Den här slajden har inga anteckningar.</p>' : ratt}</div>${tab === 'ratt' ? G.nav : ''}</div></div>`
    }
    const tab = pane.mob
    return `<div class="rmob">${head}${tab === 'lag' ? lag : tab === 'ratt' ? ratt : pres + notes}</div>
      <div class="rfoot">${tab === 'pres' ? nav : tab === 'ratt' ? G.nav : ''}<nav class="rtabs" role="tablist">${TABS.map(([k, ic, l]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" data-act="pane" data-v="${k}"><span>${ic}</span>${l}${k === 'ratt' ? badge : ''}</button>`).join('')}</nav></div>`
  }

  // Ny fråga i rättningen: börja högst upp, och rulla fram frågans knapp i raden
  let picked = null
  function showPicked() {
    const card = app.querySelector('[data-gq]'); if (!card) { picked = null; return }
    if (card.dataset.gq === picked) return
    const row = app.querySelector('.gstrip'), on = row.querySelector('.on'), first = picked === null
    picked = card.dataset.gq
    if (on) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2
    const box = row.closest('.rscroll')
    if (box) box.scrollTop = 0; else if (!first) scrollTo(0, 0)
  }

  function render() {
    if (mixer().busy || pressing) { renderLater = true; return }   // vänta tills volymreglaget eller knappen släpps
    // Behåll det som är utfällt och det som är ifyllt när sidan ritas om
    const openD = [...app.querySelectorAll('details[id]')].filter(d => d.open).map(d => d.id)
    const ae = document.activeElement, own = ae?.dataset?.own ? { id: ae.id, v: ae.value } : null   // rutan för egna poäng som du skriver i
    const scrolls = [...app.querySelectorAll('[data-keep]')].map(el => [el.dataset.keep, el.scrollTop, el.scrollLeft])
    const status = { draft: 'Inte öppnad', open: 'Öppen', closed: 'Stängd' }
    document.body.classList.toggle('testmode', !!quiz.test_mode)
    const L = layoutNow()
    for (const x of ['desk', 'pad', 'mob']) document.body.classList.toggle(`l-${x}`, x === L)
    const lagBox = `<section class="box">
        <h2>Lag (${S.teams.length})</h2>
        <div class="tchips">${S.teams.map(t => { const go = S.rounds.some(r => r.status !== 'draft')
          return `<span class="${t.flag_ready && !go ? 'ready' : ''}">${flagSVG(t.flag, t.name, 'fchip')}${esc(t.name)} <small>${S.members.filter(m => m.team_id === t.id).length} pers</small>
          ${!go ? (t.flag_ready ? '<small class="rdy">✅ redo</small>' : '<small>gör flaggan…</small>') : ''}
          ${go || t.flag_ready ? `<button class="link" data-act="hflag" data-t="${t.id}" data-v="${t.flag_open && go ? 'lock' : 'unlock'}" title="${t.flag_open && go ? 'Lås flaggan igen' : 'Låt kaptenen ändra flaggan'}">${t.flag_open && go ? '🔒' : '🔓'}</button>` : ''}
          ${t.flag ? `<button class="link" data-act="hflag" data-t="${t.id}" data-v="reset" title="Ta bort flaggan så att kaptenen gör en ny">↺</button>` : ''}</span>` }).join('') || '<span class="mut">Inga lag än</span>'}</div>
        ${S.teams.length ? `<p class="mut small">${S.rounds.some(r => r.status !== 'draft') ? '' : `${S.teams.filter(t => t.flag_ready).length} av ${S.teams.length} lag har hissat flaggan. `}Kaptenen hissar flaggan när laget är redo, annars låses den när första rundan öppnas. 🔓 låter ett lag ändra sin flagga igen och ↺ tar bort den.</p>` : ''}
        ${moveBox()}
        <div class="reactrow"><span><b>Reaktioner</b> <span class="mut">❤️ 👍 😂 🔥 👏 från mobilerna till storbilden</span></span>
          <button class="${quiz.reactions_on ? 'pri' : 'sec'} small" data-act="reactions" aria-pressed="${quiz.reactions_on}">${quiz.reactions_on ? 'På' : 'Av'}</button></div>
        <details class="qrd" id="d-qr"><summary>Visa QR-kod för att gå med i quizet</summary>
          <div class="qr"><img id="qq" alt="QR-kod till quizet"><p>${esc(location.origin)}/?quiz=${esc(quiz.join_code)}</p></div></details>
      </section>`
    const rattBox = `${S.grades.some(g => g.graded) ? `<section class="box"><h2>Ställning just nu</h2><table><thead><tr><th>Lag</th><th>Poäng</th></tr></thead><tbody>${[...S.teams].sort((a, b) => total(b) - total(a)).map(t => `<tr><td>${esc(t.name)}</td><td>${fx(total(t))}</td></tr>`).join('')}</tbody></table></section>` : ''}
      ${[...S.rounds].sort((a, b) => (b.solo && b.status === 'open') - (a.solo && a.status === 'open')).map(r => {   // en öppen ensam fråga ligger överst
        const qs = S.questions.filter(q => q.round_id === r.id)
        const btn = r.status === 'draft' ? `<button class="pri small" data-act="open" data-r="${r.id}">Öppna ${thing(r)}</button>`
          : r.status === 'open' ? `<button class="${armed[r.id] ? 'veto' : 'pri'} small" data-act="close" data-r="${r.id}">${armed[r.id] ? 'Säker? Tryck igen för att stänga' : `Stäng ${thing(r)}`}</button>`
          : `<button class="link" data-act="open" data-r="${r.id}">Öppna igen</button>`
        return `<section class="box${r.solo ? ' solo' : ''}">
          <div class="rhead"><h2>${esc(r.name)} <span class="badge b-${r.status}">${status[r.status]}</span></h2>${btn}</div>
          ${r.solo && r.status === 'closed' ? '' : `<p class="mut">${qs.map(q => `${r.solo ? '' : `F${q.nr}: `}${esc(stripNo(q.label))}`).join(' · ')}</p>`}
          ${r.status === 'closed' ? grading(r, qs) : r.status === 'draft' ? '' : openRound(r, qs)}
        </section>`
      }).join('')}
      ${S.rounds.length ? '' : `<section class="box"><h2>Inga frågor än</h2><p>Bygg frågorna i presentationen, så dyker de upp här.</p>
        <a class="pri btnlink" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}&presentation">Bygg quizet</a></section>`}`
    const resetBox = `<details class="box" id="d-reset"><summary><b>Nollställ</b> <span class="mut">(efter en testkörning)</span></summary>
        <p class="mut">Alla frågor blir "inte öppnade" igen och alla svar och poäng försvinner. Frågorna finns kvar.</p>
        <div class="row">
          <button class="${armed.reset ? 'veto' : 'sec'}" data-act="reset" data-v="0">${armed.reset ? 'Säker? Tryck igen' : 'Nollställ svar och poäng'}</button>
          <button class="${armed.resetall ? 'veto' : 'sec'}" data-act="resetall" data-v="1">${armed.resetall ? 'Säker? Tryck igen' : 'Nollställ och ta bort alla lag'}</button>
        </div></details>`
    if (L === 'desk') app.innerHTML = `${hostTabs('kor')}
      ${offlineBar()}
      ${quiz.test_mode ? '<div class="testband">🧪 TESTLÄGE <span>Lagens mobiler kan börja om. Stängs av när du nollställer.</span></div>' : ''}
      <div class="hosthead"><div><p class="kick">Kör quiz</p><h1>${esc(quiz.title)}</h1></div>
        <p class="mut">Inloggad som ${esc(user.email)} · <button class="link" id="out">Logga ut</button></p></div>
      <div class="quizbar">
        <label for="pick" class="mut">Quiz:</label>
        <select id="pick">${quizzes.map(z => `<option value="${esc(z.join_code)}" ${z.id === quiz.id ? 'selected' : ''}>${esc(z.title)}${z.quiz_date ? ' · ' + esc(z.quiz_date) : ''}</option>`).join('')}</select>
        <a class="link" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}&presentation">Presentation och frågor</a>
        <button class="${quiz.test_mode ? 'testbtn on' : 'sec'} small" data-act="testmode" aria-pressed="${!!quiz.test_mode}" title="Testläge: lagens mobiler får knappen Börja om på den här telefonen">🧪 Testläge: ${quiz.test_mode ? 'På' : 'Av'}</button>
      </div>
      <div class="colbtns"><button class="${hide.left ? 'sec' : 'veto'} small" data-act="col" data-v="left" aria-pressed="${!hide.left}">◧ Storbilden</button><button class="${hide.right ? 'sec' : 'veto'} small" data-act="col" data-v="right" aria-pressed="${!hide.right}">Svar och rättning ◨</button></div>
      <div class="hostcols${hide.left ? ' noleft' : ''}${hide.right ? ' noright' : ''}"><div class="hleft" data-keep="left">
      <div class="stickybar">
        <div class="sbtop"><span><b>Storbilden</b> <span class="mut">visar nu ${esc(MODE_TXT[quiz.display?.mode] || '')}</span></span>
          <span class="row"><button class="${dev.open ? 'veto' : 'sec'} small" data-act="pair" aria-pressed="${dev.open}">📱 Koppla platta</button>
          <button class="${quiz.display?.mode === 'camera' ? 'veto' : 'sec'} small" data-act="camera">📷 Kamera</button>
          <button class="sec small" data-act="bigscreen">🖥️ Öppna storbilden</button></span></div>
        <div id="devslot"></div>
        <div id="screenpick"></div>
        <div id="camslot"></div>
        <div class="row">${[['lobby', 'QR och lag'], ['slide', 'Presentation'], ['status', 'Rundstatus'], ['scores', 'Ställning']].map(([m, l]) =>
          `<button class="${quiz.display?.mode === m ? 'veto' : 'sec'}" data-act="display" data-m="${m}">${l}</button>`).join('')}</div>
        ${S.rounds.length && S.rounds.every(r => r.status === 'closed') ? `<div class="row revnav">
          <button class="${quiz.display?.mode === 'podium' ? 'veto' : 'pri'}" data-act="display" data-m="podium">🏆 Visa vinnarna på prispallen${(() => { const n = S.grades.filter(g => !g.graded).length; return n ? ` (${n} svar är inte rättade)` : '' })()}</button></div>` : ''}
        ${timerStrip()}
        ${quiz.display?.mode === 'slide' ? '' : revNav()}
        ${slideNav()}
        ${quiz.display?.mode === 'slide' ? '' : '<div id="audioslot"></div>'}
      </div>
      ${lagBox}</div><div class="hright">
      ${rattBox}
      ${resetBox}</div></div>`
    else app.innerHTML = touchView(L, { lagBox, rattBox, resetBox })
    const shown = quiz.display?.mode === 'slide' ? S.deck.slides[slideIdx()] : null
    local.setSlide(shown ? quiz.display.slide : null, shown); local.setMedia(quiz.display?.media)
    remote.setSlide(shown ? quiz.display.slide : null, shown, quiz.display?.media)
    document.getElementById('audioslot')?.append(mixer().panel)
    const cs = document.getElementById('camslot'); if (cs) { cs.append(cam.panel); cam.update() }
    document.getElementById('devslot')?.append(dev.panel)
    scrolls.forEach(([k, y, x]) => { const el = app.querySelector(`[data-keep="${k}"]`); if (el) { el.scrollTop = y; el.scrollLeft = x } })
    showPicked()
    openD.forEach(id => { const d = document.getElementById(id); if (d) d.open = true })
    if (own) { const el = document.getElementById(own.id); if (el && !el.disabled) { el.value = own.v; el.focus() } }
    autoJudge(); autoClose()
    app.querySelectorAll('select[data-mv]').forEach(sel => {
      if (moveTo[sel.dataset.mv]) sel.value = moveTo[sel.dataset.mv]
      sel.onchange = () => { moveTo[sel.dataset.mv] = sel.value }
    })
    // Från presentatören: "Nollställ i Kör quiz" öppnar rutan och visar den
    if (location.hash === '#nollstall') {
      history.replaceState(null, '', location.pathname + location.search)
      const d = document.getElementById('d-reset'); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); d.classList.add('flash') }
    }
    const pick = document.getElementById('pick'), out = document.getElementById('out')
    if (pick) pick.onchange = e => { location.href = `/?vard&quiz=${encodeURIComponent(e.target.value)}` }
    if (out) out.onclick = logout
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
      .map(([t, g]) => ({ team_id: t.id, question_id: q.id, points: sugg(q, t, g, S.facit[q.round_id]?.[q.id]).points }))
    if (!items.length) return 0
    return call('apply_suggestions', { p_round: q.round_id, p_items: items })
  }

  // Rita inte om medan ett finger eller en musknapp är nere, annars kan trycket försvinna
  let pressing = false, pressT, lastKey = '', lastAt = 0
  document.addEventListener('pointerdown', () => { pressing = true; clearTimeout(pressT); pressT = setTimeout(lift, 8000) })
  const lift = () => { pressing = false; if (renderLater && !mixer().busy) { renderLater = false; render() } }
  for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { clearTimeout(pressT); pressT = setTimeout(lift, 60) })

  // Svep åt sidan på slajden för att bläddra
  let sw = null
  app.addEventListener('pointerdown', e => { sw = e.isPrimary && e.pointerType !== 'mouse' && e.target.closest('[data-swipe]') ? { x: e.clientX, y: e.clientY, t: Date.now() } : null })
  document.addEventListener('pointercancel', () => { sw = null })
  document.addEventListener('pointerup', e => {
    if (!sw || !e.isPrimary) return
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y, quick = Date.now() - sw.t < 1000; sw = null
    if (quick && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) step(dx < 0 ? 1 : -1)
  })
  // Vrids plattan eller ändras fönstret byter vi upplägg
  let lay = layoutNow()
  addEventListener('resize', () => { const l = layoutNow(); if (l !== lay) { lay = l; if (S.ready) render() } })

  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return
    const id = b.dataset.r, act = b.dataset.act
    // Ett dubbeltryck av misstag ska inte räknas som "Säker? Tryck igen"
    const key = [act, id, b.dataset.q, b.dataset.t, b.dataset.m, b.dataset.v].join(), quick = key === lastKey && Date.now() - lastAt < 500
    lastKey = key; lastAt = Date.now()
    if (quick && (['close', 'reopen', 'reset', 'resetall', 'bzreset', 'move'].includes(act) || (act === 'tmr' && b.dataset.v === 'cancel') || (act === 'hflag' && b.dataset.v === 'reset'))) return
    if (act === 'pane') {
      const L = layoutNow() === 'pad' ? 'pad' : 'mob'
      if (pane[L] === b.dataset.v) return
      pane[L] = b.dataset.v; sessionStorage.setItem(L === 'pad' ? 'kor-hoger' : 'kor-flik', b.dataset.v); render()
      if (L === 'mob') scrollTo(0, 0)
      return
    }
    if (act === 'gsel') { if (b.dataset.q) { gsel = b.dataset.q; render() } return }
    if (act === 'pair') { dev.toggle(); render(); return }
    if (act === 'bzreset' && !armed['bz' + b.dataset.q]) {
      armed['bz' + b.dataset.q] = true; render()
      setTimeout(() => { armed['bz' + b.dataset.q] = false; render() }, 4000)
      return
    }
    if (['bzrel', 'bzjudge', 'bzundo', 'bzreset'].includes(act)) {
      const qid = b.dataset.q
      armed['bz' + qid] = false
      b.disabled = true
      try {
        if (act === 'bzrel') await call('buzz_release', { p_question: qid })
        if (act === 'bzjudge') { stopAuto(`${qid}:${b.dataset.t}`); await call('buzz_judge', { p_question: qid, p_team: b.dataset.t, p_result: b.dataset.v }) }
        if (act === 'bzundo') {
          const last = buzzInfo(S.buzz, qid).last
          if (last) stopAuto(`${qid}:${last.team_id}`)   // appen ska inte rätta om det ni just ångrade
          await call('buzz_undo', { p_question: qid })
        }
        if (act === 'bzreset') { await call('buzz_reset', { p_question: qid }); clearAuto(qid); ctl.send({ type: 'bzclear', q: qid }) }
      } catch {}
      await load(); render(); return
    }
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
      // Tillbaka till presentationen: visa slajden du har förberett medan kameran syntes
      if (act === 'camback' && cur.back?.mode === 'slide' && S.deck.slides.length) { try { await showSlide(prepIdx()) } catch {} ; await load(); render(); return }
      const d = act === 'camshow' ? { mode: 'camera', back: cur.mode === 'camera' ? cur.back : cur } : (cur.back || { mode: 'lobby' })
      if (d.media) delete d.media   // en gammal video ska inte starta igen när vi kommer tillbaka
      quiz.display = d; render()
      try { await call('set_display', { p_quiz: quiz.id, p_display: d }) } catch {}
      await load(); render(); return
    }
    if (act === 'part' || act === 'pt') {
      const t = S.teams.find(x => x.id === b.dataset.t), q = S.questions.find(x => x.id === b.dataset.q)
      const facit = S.facit[q.round_id]?.[q.id] || [], g = grade(t, q)
      if (act === 'pt') {
        // Full poäng eller noll på fritext och ordning gäller alla delar, så att färgerna i mobilen stämmer
        // −½ och +½ räknas från poängen just nu, så att snabba tryck i rad aldrig tappas
        const now = () => g?.graded ? Number(g.points) : sugg(q, t, g, facit).points
        const v = b.dataset.d ? Math.max(0, Math.min(Number(b.dataset.mx), now() + Number(b.dataset.d))) : Number(b.dataset.v), all = hasParts(q) && !isSeg(q) && !isBrain(q) && !isAllOrd(q) && g?.final && (v === q.fields.length || v === 0)
        saveGrade(t, q, v, all ? q.fields.map(() => v ? 1 : 0) : null); return
      }
      const old = marks(q, g, facit), k = Number(b.dataset.k), now = old.map((m, i) => i === k ? nextMark(m) : m)
      const cur = g.graded ? Number(g.points) : sugg(q, t, g, facit).points
      const v = cur + marksPoints(q, facit, now) - marksPoints(q, facit, old)
      saveGrade(t, q, Math.max(0, Math.min(maxPoints(q, facit), v)), now); return
    }
    if (act === 'hflag') {
      if (b.dataset.v === 'reset' && !armed['f' + b.dataset.t]) { armed['f' + b.dataset.t] = true; b.textContent = 'Säker? ↺'; setTimeout(() => { armed['f' + b.dataset.t] = false; render() }, 3000); return }
      armed['f' + b.dataset.t] = false
      b.disabled = true
      try { await call('host_flag', { p_team: b.dataset.t, p_action: b.dataset.v }) } catch {}
      await load(); render(); return
    }
    if (act === 'testmode') {
      b.disabled = true
      try { await call('set_test_mode', { p_quiz: quiz.id, p_on: !quiz.test_mode }); quiz.test_mode = !quiz.test_mode; toast(quiz.test_mode ? 'Testläget är på' : 'Testläget är av') } catch {}
      render(); return
    }
    if (act === 'move') {
      const mid = b.dataset.m, to = moveTo[mid]
      if (!to) { toast('Välj först vilket lag personen ska till'); return }
      const k = 'mv' + mid
      if (!armed[k]) { armed[k] = true; render(); setTimeout(() => { if (armed[k]) { armed[k] = false; render() } }, 4000); return }
      armed[k] = false; b.disabled = true
      const who = S.members.find(m => m.id === mid)?.name, dest = S.teams.find(t => t.id === to)?.name
      try { await call('move_member', { p_member: mid, p_team: to }); delete moveTo[mid]; toast(`${who} är flyttad till ${dest}`) } catch {}
      await load(); render(); return
    }
    if (act === 'reactions') {
      b.disabled = true
      try { await call('set_reactions', { p_quiz: quiz.id, p_on: !quiz.reactions_on }); quiz.reactions_on = !quiz.reactions_on } catch {}
      render(); return
    }
    if (act === 'prep') { setPrep(+b.dataset.n); return }
    if (act === 'tmr') {
      const q = b.dataset.q, v = b.dataset.v
      if (v === 'cancel' && !armed['tc' + q]) { armed['tc' + q] = true; render(); setTimeout(() => { armed['tc' + q] = false; render() }, 4000); return }
      armed['tc' + q] = false
      if (v === 'cancel') setCancelled([...cancelled(), q])   // starta inte igen av sig själv
      b.disabled = true
      try { await call('timer_ctl', { p_question: q, p_action: v }) } catch {}
      await load(); render(); return
    }
    if (act === 'tstart') {
      b.disabled = true
      setCancelled(cancelled().filter(x => x !== b.dataset.q))
      try { await call('start_timer', { p_question: b.dataset.q, p_secs: +b.dataset.s }) } catch {}
      await load(); render(); return
    }
    if (act === 'unlock') { unlocked[b.dataset.q] = true; render(); return }
    if (act === 'relock') { delete unlocked[b.dataset.q]; render(); return }
    if (act === 'slide') { b.disabled = true; try { await showSlide(+b.dataset.n) } catch {} ; return }
    if (act === 'display' && b.dataset.m === 'slide') {
      await loadDeck()
      if (!S.deck.slides.length) { toast('Presentationen är tom. Tryck på "Redigera presentationen" först.'); return }
      try { await showSlide(prepIdx()) } catch {}
      return
    }
    if (act === 'reset' || act === 'resetall') {
      if (!armed[act]) { armed[act] = true; render(); setTimeout(() => { armed[act] = false; render() }, 4000); return }
      armed[act] = false
      try { await call('reset_quiz', { p_quiz: quiz.id, p_teams: act === 'resetall' }); S.facit = {}; toast('Quizet är nollställt') } catch {}
      await load(); render(); return
    }
    if (['accept', 'reveal', 'display'].includes(act)) {
      b.disabled = true
      await saveChain   // låt klicken i rättningen sparas klart först
      try {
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
      if (act !== 'display') ctl.send({ type: 'graded' })
      await load(); render()
      return
    }
    if (act === 'close' && !armed[id]) {
      armed[id] = true; render()
      setTimeout(() => { armed[id] = false; render() }, 4000)
      return
    }
    if (act === 'reopen' && !armed['re' + id]) {
      armed['re' + id] = true; render()
      setTimeout(() => { armed['re' + id] = false; render() }, 4000)
      return
    }
    armed[id] = armed['re' + id] = false
    b.disabled = true
    try {
      await call('set_round_status', { p_round: id, p_status: b.dataset.act !== 'close' ? 'open' : 'closed' })
      const r = S.rounds.find(x => x.id === id)
      toast(`${r?.solo ? r.name : 'Rundan'} är ${b.dataset.act !== 'close' ? 'öppen' : 'stängd'}`)
    } catch {}
    await load(); render()
    // Står storbilden redan på nästa rundas start eller fråga öppnas den nu, när den förra är stängd
    if (b.dataset.act === 'close' && quiz.display?.mode === 'slide') await afterShow(S.deck.slides[slideIdx()])
  })

  // Egna poäng på snabbhetsfrågan: skrivs i rutan och sparas när du lämnar den eller trycker Enter
  app.addEventListener('change', async e => {
    const el = e.target.closest('input[data-own]'); if (!el) return
    const v = Math.max(0, Math.min(10, Math.round(Number(String(el.value).replace(',', '.')) * 2) / 2))
    if (!Number.isFinite(v)) { render(); return }
    el.disabled = true
    try { await call('set_points', { p_team: el.dataset.t, p_question: el.dataset.q, p_points: v }) } catch {}
    ctl.send({ type: 'graded' })
    await load(); render()
  })

  // Live: ladda om när något händer, men högst några gånger i sekunden
  let t
  const soon = () => { clearTimeout(t); t = setTimeout(async () => { await load(); render() }, 250) }
  let lost = false
  sb.channel('vard')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'answers' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${quiz.id}` }, () => { S.remStale = true; soon() })
    .subscribe(s => {
      // Efter ett avbrott (t.ex. när plattan har sovit) hämtar vi allt på nytt
      if (s === 'SUBSCRIBED') { if (lost) { lost = false; S.remStale = true; soon() } } else lost = true
    })
  addEventListener('online', soon)
  addEventListener('offline', () => { S.offline = true; render() })
  listenBuzz(quiz.id, soon, 'spak-vard')

  // Bläddra med piltangenterna eller en klicker när presentationen visas
  document.addEventListener('keydown', e => {
    if (!S.deck.slides.length || e.target.closest('input, textarea, select') || (e.key === ' ' && e.target.closest('button'))) return
    const dir = ['ArrowRight', 'PageDown', ' '].includes(e.key) ? 1 : ['ArrowLeft', 'PageUp'].includes(e.key) ? -1 : 0
    if (!dir) return
    e.preventDefault(); step(dir)
  })
  // Piltangenter och klicker i storbildsfönstret bläddrar också (fönstret är öppnat härifrån)
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.data?.type !== 'storbild-nav') return
    step(e.data.dir > 0 ? 1 : -1)
  })
  // Ett steg framåt eller bakåt: på storbilden om den visar presentationen, annars i förberedelsen
  function step(dir) {
    if (quiz.display?.mode === 'camera') return
    const live = quiz.display?.mode === 'slide', i = (live ? slideIdx() : prepIdx()) + dir
    if (i < 0 || i >= S.deck.slides.length) return
    if (live) showSlide(i).catch(() => {}); else setPrep(i)
  }
  // Nedräkningen i timerraden, och en koll mot databasen när en timer når noll
  let asked = 0, retry = 0
  setInterval(async () => {
    for (const el of document.querySelectorAll('.tleft[data-q]')) {
      const t = S.timers.find(x => x.q === el.dataset.q), left = secsLeft(t, S.toff)
      el.textContent = fmtSecs(left); el.classList.toggle('low', timerState(t) === 'run' && left <= 10)
    }
    const due = S.timers.some(t => timerState(t) === 'run' && secsLeft(t, S.toff) <= 0)
    ctl.set({ big: bigScreenOpen() })
    if (S.offline && Date.now() - retry > 3000) { retry = Date.now(); await load(); render() }
    if (due && Date.now() - asked > 2000) { asked = Date.now(); await load(); render() }
  }, 250)
  keepAwake()
  document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible') { S.remStale = true; await Promise.all([load(), loadDeck()]); render() } })

  await Promise.all([load(), loadDeck()]); S.ready = true; loadAudio(); render()
}
