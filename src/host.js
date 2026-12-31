// Värdvyn för Marcus och Simon: logga in, öppna och stäng rundor, följ lagen live.
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc, nice, toast, call } from './ui.js'
import { suggest, altsOf, mainOf, facitAll, fx, show, close, linesTxt, norm, lev, segMatch, isSeg, isOrd, isSld, isPin, isBrain, isBuzz, isPair, maxPoints, sldFmt } from './grade.js'
import { pairPics, pairFacitHTML, leftPic, leftText, rightPic, rightText } from './pair.js'
import { isMulti, hasPics, chipsHTML, listTxt } from './mc.js'
import { fullPoints, hasParts, isAllOrd, marksOf, marksPoints, nextMark, markCls, markSign, markWord, brainMissing } from './facit.js'
import { fetchBuzz, listenBuzz, buzzInfo, fmtMs, buzzSuggest, buzzTextOk, SOUND_NAMES } from './buzz.js'
import { isTrap, fetchTrap, listenTrap, trapStep, trapView, trapPts, trapFull, secTxt } from './trap.js'
import { pinBoardHTML, isIdle } from './qcards.js'
import { isBetting, betDelta, betSlide, stakeTxt } from './bet.js'
import { livePanel, liveAsk, liveFacit, liveFacits, liveMissing, liveOptions } from './live.js'
import { flagSVG } from './flag.js'
import { listQuizzes } from './editor.js'
import { slideHTML, audioClips, videoItems, imageUrls, gifUrls, preload, quizFromDeck, applyBinds, liveSlide, uid } from './slides.js'
import { wheelOf, newSpin, spinOf, spinWatch, createSpinner, wheelFont, wheelTitle, withFields, weighted } from './wheel.js'
import { pollOf, pollQ, pollName, result, wheelFields, linkedPoll, wheelAfter, listenPolls, fillPoll, pollPanel, pollSub } from './poll.js'
import { createPlayer, animOf, stepsOf, stepOf, stepName, seen, questionSeen } from './anim.js'
import { snapshot, diffOps, lineAt } from './deckops.js'
import { numberQuestions, slideNumbers, stripNo } from './numbers.js'
import { createMixer } from './audio.js'
import { createSoundBoard } from './ljudknappar.js'
import { createColors } from './farger.js'
import { createDownloads } from './offline.js'
import { openBigScreen, bigScreenOpen, keepAwake } from './screen.js'
import { canCast, createCaster } from './cast.js'
import { createControl, createRemoteMixer, devicePanel, layoutNow, followPointer, coarse, savedRemote, forgetRemote } from './control.js'
import { cameraWatch, cameraUrl, camToken, setCamToken } from './camera.js'
import { nextStep, gradeStart, heldBack } from './nextstep.js'
import { createTeams, seatFree } from './lagen.js'
import './kor.css'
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
    import('./backup.js').then(m => m.keepBackingUp()).catch(() => {})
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
  const S = { quiz: null, rounds: [], teams: [], members: [], questions: [], answers: [], votes: [], grades: [], facit: {}, deck: { slides: [] }, timers: [], toff: 0, buzz: null, trap: null, live: {}, bonuses: [], bets: [], stakes: [], polls: {} }
  const armed = {}   // "Säker?"-läge på stäng-knappen
  // Två flikar: scenen (storbilden) och rättningen. Varje enhet minns sin egen.
  let view = sessionStorage.getItem('kor-vy') === 'ratt' ? 'ratt' : 'scen'
  const setView = v => { view = v; setList(false); sessionStorage.setItem('kor-vy', v) }
  document.body.classList.add('kor')
  followPointer()
  const unlocked = {}  // frågor som värden har låst upp för att ändra rättningen
  const quizzes = device ? [] : await listQuizzes()
  // Video-knapparna skickar play/paus/börja om till storbilden via samma läge som slajden
  // Volymen följer med varje kommando, och skickas också när man drar i volymreglaget
  // (högst några gånger i sekunden, så att storbilden inte översköljs)
  const sendMedia = (i, cmd) => {
    if (quiz.display?.mode !== 'slide') return
    const step = stepNow()   // delmomentet som visas följer med, annars backar slajden
    const d = { mode: 'slide', slide: quiz.display.slide, media: { slide: quiz.display.slide, ...(step ? { step } : {}), ...wheelKeep(), i, cmd, ...(Number.isFinite(mixer().volume) ? { vol: mixer().volume } : {}), n: Date.now() } }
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
    onState: slow => { shareAudio(slow); if (!slow) { mediaChanged(); sounds?.draw() } }
  })
  // Ljudet spelas från datorn. En platta visar samma knappar men skickar trycken dit.
  // En värd som är inloggad på en platta utan att någon dator är igång spelar ljudet själv, som förut.
  const remote = createRemoteMixer({ player: () => ctl.player(), send: m => ctl.send(m), onVideo: sendMedia })
  // Den gula knappen erbjuder "Spela ljudet" tills det är spelat, så den ritas om när ljudet startar eller stannar
  let mediaT = null, mediaSeen = ''
  function mediaChanged() {
    clearTimeout(mediaT)
    mediaT = setTimeout(() => { const k = JSON.stringify(mixer().unplayed()); if (S.ready && k !== mediaSeen) { mediaSeen = k; render() } }, 60)
  }
  const mixer = () => device || (coarse() && ctl.player()) ? remote : local
  let localDeck = null, localBoard = null, sounds = null
  const downloads = createDownloads()
  function loadAudio() {
    remote.load(audioClips(S.deck)); remote.setBoard(sounds.list)
    if (mixer() === local && localDeck !== S.deck) { localDeck = S.deck; local.load(S.deck) }   // plattan laddar inte ner ljudfilerna
    if (mixer() === local && localBoard !== sounds.list) { localBoard = sounds.list; local.setBoard(localBoard) }
    // Datorn laddar ner både ljud och video i förväg. Storbilden använder samma filer.
    if (!device && !coarse()) {
      const v = videoItems(S.deck)
      downloads.set([...audioClips(S.deck), ...sounds.list, ...v.filter(x => x.url)].map(x => ({ url: x.url, name: x.name || 'Video' })), v.filter(x => !x.url).length, gifUrls(S.deck))
    }
  }
  // Tidslinjen skickas en gång i sekunden, men play, paus och volym direkt
  let audT = null, audSlow = false, audAt = 0
  function shareAudio(slow = false) {
    if (device || coarse() || (audT && (slow || !audSlow))) return
    clearTimeout(audT); audSlow = slow
    audT = setTimeout(() => { audT = null; audAt = Date.now(); ctl.send({ type: 'state', audio: local.state() }) }, slow ? Math.max(60, 1000 - (Date.now() - audAt)) : 60)
  }

  const { data: quiz } = await sb.from('quizzes').select('id, title, join_code, display, reactions_on, test_mode, team_max').eq('join_code', quizCode).maybeSingle()
  if (!quiz) { document.body.classList.remove('kor'); app.innerHTML = `${hostTabs('kor')}<h1>Hittar inget quiz med koden ${esc(quizCode)}</h1><a class="link" href="/?vard">Till Mina quiz</a>`; return }
  const cam = cameraPanel()
  // Livefrågan: panelen där frågan skrivs under kvällen. Skriver någon ritas knappen om strax efteråt.
  let liveT = null
  const pane = livePanel({
    onChange: () => { clearTimeout(liveT); liveT = setTimeout(() => render(), 150) },
    onSaved: () => { ctl.send({ type: 'live' }); soon() }
  })
  S.quiz = quiz
  // Rummet där enheterna hittar varandra, och panelen där en platta kopplas
  const ctl = createControl({
    me: { kind: device || coarse() ? 'fjarr' : 'dator', device: device?.id || null, big: false },
    onPeers: () => { shareCam(); showDevices(); if (S.ready) { loadAudio(); render() } },
    onMsg: m => {
      if (m.type === 'ask') shareCam(m.from)
      if (m.type === 'cam' && m.token && (device || coarse()) && m.token !== camToken(quiz.id)) { setCamToken(quiz.id, m.token); cam.restart() }
      if (m.type === 'ask') { if (!device && !coarse()) shareAudio(); if (S.ready && quiz.display?.mode !== 'slide') ctl.send({ type: 'prep', to: m.from, id: sessionStorage.getItem(slideKey) }) }
      if (m.type === 'state' && m.from === ctl.player()?.tab) { remote.setState(m.audio); mediaChanged(); sounds.draw() }
      if (m.type === 'board') sounds.load()
      if (m.type === 'audio' && !device) local.command(m)
      if (m.type === 'prep' && m.id && m.id !== sessionStorage.getItem(slideKey)) { sessionStorage.setItem(slideKey, m.id); pick = null; if (S.ready) render() }
      if (m.type === 'cancelled') sessionStorage.setItem(cancelledKey, JSON.stringify(m.list || []))
      if (m.type === 'noauto') noAuto.add(m.key)
      if (m.type === 'bzclear') clearAuto(m.q)
      if (m.type === 'live' && S.ready) soon()     // en annan värd skriver på livefrågan
      if (m.type === 'graded' && S.ready) soon()   // en annan värd har rättat, hämta poängen
    }
  })
  // Datorn med storbilden delar kamerans kod, så att QR-koden och livebilden fungerar från plattan också
  let camLead = false
  function shareCam(to) {
    const lead = !device && !coarse() && ctl.player()?.tab === ctl.tab
    if (lead && (to || !camLead)) ctl.send({ type: 'cam', token: camToken(quiz.id), ...(to ? { to } : {}) })
    camLead = lead
  }
  // Storbilden på en tv. Då hörs även ljudfilerna ur tv:n i stället för ur datorn.
  const bigUrl = `/?storbild${quizCode !== 'test' ? '&quiz=' + encodeURIComponent(quizCode) : ''}`
  let castErr = null   // visas i menyn, eftersom ett litet meddelande skulle hamna bakom den
  const caster = createCaster({
    url: bigUrl, key: quiz.id,
    onChange: () => { local.setOut(caster.on ? caster.send : null); if (S.ready) render() },
    onLost: () => toast('Tv:n tappade storbilden. Ljudet spelas från datorn igen.'),
    onMessage: m => { if (m.type === 'ljudfel') { local.playHere(m.id); toast('Tv:n kunde inte spela ljudet, så det spelas från datorn.') } }
  })
  const dev = devicePanel(quiz.id, { full: !device, onChange: async () => { S.remStale = true; await load(); render() } })
  // Ljudknapparna. Panelen ligger ovanför raden längst ner och är öppen tills man stänger den.
  sounds = createSoundBoard({
    quizId: quiz.id, mixer, canEdit: !device && !coarse(), ico: n => ico(n), player: () => mixer() === local || ctl.player(),
    quiet: () => S.rounds.some(r => r.status !== 'draft') && !S.rounds.every(r => r.status === 'closed'),
    onLoad: list => { if (S.ready) { if (list) loadAudio(); render() } }, onSaved: () => ctl.send({ type: 'board' })
  })
  const colors = createColors({ quizId: quiz.id, ico: n => ico(n) })   // storbildens färger, rutan öppnas från menyn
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
  let maxBusy = 0   // "Max per lag" sparas just nu: en hämtning får inte visa den gamla siffran
  let sending = 0, sent = 0, showChain = Promise.resolve()   // slajdbyten som är på väg till databasen
  async function load() {
    const before = sent, wasSending = sending, started = ++gradeClock
    const { data: z, error: off } = await sb.from('quizzes').select('display, reactions_on, test_mode, team_max').eq('id', quiz.id).single()
    // Tappar enheten nätet behåller vi det som syns, i stället för att allt töms
    S.offline = !!off
    if (off) return
    if (S.remStale !== false) loadRemotes()
    if (S.askStale !== false) loadAsks()
    // Ett svar som är äldre än ditt senaste tryck får inte bläddra tillbaka slajden
    if (!sending && !wasSending && before === sent) quiz.display = z?.display || { mode: 'lobby' }
    keepStep()
    if (quiz.display.mode === 'slide' && quiz.display.slide) sessionStorage.setItem(slideKey, quiz.display.slide)   // förberedelsen utgår från slajden som senast visades, på alla enheter
    quiz.test_mode = !!z?.test_mode
    quiz.reactions_on = z?.reactions_on !== false
    if (!maxBusy && z?.team_max) quiz.team_max = z.team_max
    const began = Date.now()
    const [r, t, bo] = await Promise.all([
      sb.from('rounds').select('id, position, title, status').eq('quiz_id', quiz.id).order('position'),
      sb.from('teams').select('id, name, created_at, flag, flag_open, flag_ready').eq('quiz_id', quiz.id).order('created_at'),
      sb.from('bonuses').select('batch, team_id, question_id, points, at').eq('quiz_id', quiz.id).order('at')
    ])
    if (r.error || t.error || bo.error) { S.offline = true; return }
    S.teams = t.data || []; S.bonuses = bo.data || []
    const rounds = r.data || [], rids = rounds.map(x => x.id), tids = S.teams.map(x => x.id)
    const q = rids.length ? await sb.from('questions').select('id, round_id, position, kind, label, fields, options, layout, live, bet, revealed_at').in('round_id', rids).order('position') : { data: [] }
    if (q.error) { S.offline = true; return }
    // Har en extra livefråga kommit till (eller försvunnit) hämtas slajderna på nytt. De byts i samma stund som frågorna,
    // för slajd och fråga hittar varandra genom numret.
    const ids = (q.data || []).map(x => x.id).sort().join(), fresh = S.qids !== undefined && ids !== S.qids ? await fetchDeck() : null
    S.rounds = rounds; S.questions = numberQuestions(rounds, q.data || [])
    if (fresh) useDeck(fresh)
    keepSpin()
    if (fresh || S.qids === undefined) S.qids = ids   // kom slajderna inte fram försöker vi igen vid nästa hämtning
    const qids = S.questions.map(x => x.id)
    const [m, a, v, g] = await Promise.all([
      tids.length ? sb.from('members').select('id, team_id, name, joined_at, last_seen, ashore').in('team_id', tids).order('joined_at') : { data: [] },
      qids.length ? sb.from('answers').select('team_id, question_id, vals, locked_at').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('votes').select('team_id, question_id, member_id').in('question_id', qids) : { data: [] },
      qids.length ? sb.from('grades').select('team_id, question_id, final, points, graded, marks').in('question_id', qids) : { data: [] }
    ])
    if (m.error || a.error || v.error || g.error) { S.offline = true; return }
    S.members = m.data || []; S.answers = a.data || []; S.votes = v.data || []; S.grades = g.data || []
    S.grades.forEach(x => { const k = `${x.team_id}:${x.question_id}`; Object.assign(x, justSaved[k]?.at > started ? justSaved[k].v : null, unsaved[k]) })   // klick i rättningen som fortfarande sparas
    const betIds = S.questions.filter(q => q.bet).map(q => q.id)
    if (betIds.length) {
      const [b, s] = await Promise.all([sb.from('bets').select('question_id, team_id, member_id').in('question_id', betIds), sb.from('stakes').select('question_id, team_id, stake, locked_at').in('question_id', betIds)])
      if (b.data) S.bets = b.data
      if (s.data) S.stakes = s.data.filter(x => x.locked_at)
    }
    if (S.questions.some(q => q.live)) {
      const { data } = await sb.rpc('live_get', { p_quiz: quiz.id })
      if (data) { S.live = Object.fromEntries(data.map(x => [x.q, x])); pane.loaded(began) }
    }
    const tm = await fetchTimers(quiz.id)
    if (tm) { S.timers = tm.list; S.toff = tm.off }
    S.buzz = await fetchBuzz(quiz.id) || S.buzz
    if (S.questions.some(isTrap)) S.trap = await fetchTrap(quiz.id) || S.trap
    await loadPolls()
    // Facit hämtas för stängda rundor, och för öppna rundor med snabbhetsfrågor (för rättningen i dragordning) och trappor (för ledtrådarna)
    for (const r of S.rounds.filter(r => (r.status === 'closed' || (r.status === 'open' && S.questions.some(q => q.round_id === r.id && (isBuzz(q) || isTrap(q))))) && !S.facit[r.id])) {
      const f = await call('host_facit', { p_round: r.id })
      S.facit[r.id] = Object.fromEntries((f || []).map(x => [x.question_id, x.facit]))
    }
  }

  // Presentationen som text, med fälten i bokstavsordning. Databasen byter ordning på dem, och det är ingen ändring.
  const sameKeys = deck => JSON.stringify(deck, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v)
  // Presentationen hämtas när sidan öppnas och när du kommer tillbaka från redigeraren.
  // Alla bilder laddas i förväg, så storbilden (i samma webbläsare) visar dem direkt.
  async function loadDeck() { const d = await fetchDeck(); if (d) useDeck(d) }
  const fetchDeck = async () => { try { return await call('get_presentation', { p_quiz: quiz.id }) || { slides: [] } } catch { return null } }   // tappat nät: behåll presentationen som redan är hämtad
  function useDeck(deck) {
    S.deck = deck
    // En presentation från tiden före den löpande numreringen: räkna om numren och spara dem en gång.
    // Bara när något faktiskt skiljer sig, så att en gammal kopia aldrig skriver över en extrafråga som just lagts till.
    if (!device && S.deck.quizInSlides && S.deck.slides?.length) {
      const before = snapshot(S.deck), was = sameKeys(S.deck)
      quizFromDeck(S.deck); applyBinds(S.deck)
      const ops = sameKeys(S.deck) === was ? [] : diffOps(before, S.deck)
      if (ops.length) call('patch_presentation', { p_quiz: quiz.id, p_ops: ops }).catch(() => {})
    }
    S.nrs = slideNumbers(S.deck)
    preload(imageUrls(S.deck))
    loadAudio()
  }
  // Linjen där rättningen börjar. Allt är avslöjat = ni är klara med rättningen och kan visa avslutningen.
  const isEnded = () => S.rounds.length > 0 && S.rounds.every(r => r.status === 'closed')
  const allDone = () => isEnded() && S.questions.every(done)
  const stopHere = i => i === lineAt(S.deck) && isEnded() && !allDone()   // pilarna och klickern går inte förbi linjen av misstag
  const slideKey = `bild-${quiz.id}`
  const slideIdx = () => quiz.display?.mode === 'slide' ? S.deck.slides.findIndex(s => s.id === quiz.display.slide) : -1
  // Förberedelsen: slajden som visas när du trycker på Presentation. Medan storbilden visar
  // presentationen är det samma slajd som syns; annars kan du bläddra i den i lugn och ro.
  const prepIdx = () => Math.max(0, S.deck.slides.findIndex(s => s.id === sessionStorage.getItem(slideKey)))
  // Slajdlistan (pilen uppåt): list = utfälld, pick = slajden som är vald men inte syns för lagen än.
  // Att visa en slajd kan öppna en fråga, så det krävs alltid två tryck: välj i listan, sedan den gula knappen.
  let list = false, pick = null
  const listOpen = () => list && view === 'scen' && S.deck.slides.length > 0 && quiz.display?.mode !== 'camera'
  const pickIdx = () => listOpen() && pick ? S.deck.slides.findIndex(s => s.id === pick) : -1
  const setList = on => { list = on; pick = null }
  function setPrep(i) {
    const s = S.deck.slides[i]; if (!s) return
    pick = null
    sessionStorage.setItem(slideKey, s.id); render()
    ctl.send({ type: 'prep', id: s.id })
  }
  // Delmomenten: en slajd med klickstopp visas ett steg i taget (se src/anim.js). Varje slajd minns sitt steg,
  // så att den ser likadan ut när man bläddrar tillbaka eller har visat något annat emellan.
  const stepKey = `delmoment-${quiz.id}`
  const steps = () => { try { return JSON.parse(sessionStorage.getItem(stepKey)) || {} } catch { return {} } }
  const stepsIn = s => stepsOf(shownSlide(s))
  const stepNow = () => quiz.display?.mode === 'slide' ? stepOf(shownSlide(S.deck.slides[slideIdx()]), quiz.display.media) : 0
  function keepStep() {
    const id = quiz.display?.mode === 'slide' && quiz.display.slide; if (!id || slideIdx() < 0) return
    const all = steps(), k = stepNow(); if ((all[id] || 0) !== k) { all[id] = k; sessionStorage.setItem(stepKey, JSON.stringify(all)) }
  }
  // Snurrhjulet (src/wheel.js). Resultatet ligger i display.media och varje enhet minns det, så att temat är kvar
  // när man bläddrar tillbaka eller har visat något annat emellan. Det glöms när kvällen börjar om.
  const spinKey = `snurr-${quiz.id}`, spinLeft = spinWatch()
  const spins = () => { try { return JSON.parse(sessionStorage.getItem(spinKey)) || {} } catch { return {} } }
  const setSpins = all => sessionStorage.setItem(spinKey, JSON.stringify(all))
  const wheelKeep = () => { const m = quiz.display?.media; return { ...(m?.spin ? { spin: m.spin } : {}), ...(m?.f ? { f: m.f } : {}), ...(m?.won ? { won: m.won } : {}) } }
  const wheelNow = () => { const s = quiz.display?.mode === 'slide' ? S.deck.slides[slideIdx()] : null; return wheelOf(s) ? s : null }
  function keepSpin() {
    const sp = quiz.display?.media?.spin, all = spins()
    if (quiz.display?.mode === 'lobby' && S.rounds.every(r => r.status === 'draft')) sessionStorage.removeItem(spinKey)
    else if (sp?.slide && all[sp.slide]?.n !== sp.n) setSpins({ ...all, [sp.slide]: sp })
  }
  const spunOn = s => { const sp = spins()[s.id]; return sp && Date.now() - sp.at < 8 * 3600e3 && (sp.f || wheelOf(s)?.f)?.[sp.i] && wheelOf(s) ? sp : null }
  // Det som följer med när en slajd visas: hjulets resultat, eller på slajderna efter hjulet vad det blev
  function wheelMedia(s) {
    if (wheelOf(s)) {
      const spin = spunOn(s); if (spin) return { spin }
      const src = linkedPoll(S.deck.slides, S.deck.slides.indexOf(s)), f = src && wheelFields(pollOf(src), S.polls[src.id])
      return f ? { f } : {}
    }
    const w = S.deck.slides.slice(0, S.deck.slides.indexOf(s)).findLast(spunOn), sp = w && spunOn(w)
    return sp ? { won: { r: wheelTitle(wheelOf(w)), t: sp.t, c: sp.c } } : {}
  }
  let spinT = null
  async function spinWheel() {
    const s = wheelNow(); if (!s || spinOf(s, quiz.display.media)) return
    const { f, ...m } = quiz.display.media?.slide === s.id ? quiz.display.media : {}
    quiz.display = { mode: 'slide', slide: s.id, media: { ...m, slide: s.id, spin: { ...newSpin(withFields(s, quiz.display.media)), ...(f ? { f } : {}) } } }; keepSpin(); render()
    await sendSlide(s)
    // Kom snurret aldrig fram till databasen får ni snurra igen
    if (quiz.display?.slide === s.id && !quiz.display.media?.spin) { const { [s.id]: _, ...rest } = spins(); setSpins(rest); render() }
  }
  // Hur läget är på hjulet som syns. Kör quiz ritas om när hjulet har stannat.
  function wheelState() {
    const s = wheelNow(), left = spinLeft(s, quiz.display?.media); if (!s) return null
    clearTimeout(spinT); if (left > 0) spinT = setTimeout(render, left + 50)
    return { spun: left != null, busy: left > 0, t: quiz.display.media?.spin?.t, sized: weighted(wheelOf(withFields(s, quiz.display.media))) }
  }
  // Åsikter (src/poll.js): läget för varje omröstning och önskelåda, med slajdens id som nyckel
  let pollNr = 0
  async function loadPolls() {
    if (!S.deck.slides.some(pollOf)) { S.polls = {}; return }
    const nr = ++pollNr, { data, error } = await sb.rpc('poll_all', { p_quiz: quiz.id })
    if (!error && data && nr === pollNr) S.polls = Object.fromEntries(data.map(x => [x.slide, x]))
  }
  const pollNow = () => { const s = quiz.display?.mode === 'slide' ? S.deck.slides[slideIdx()] : null; return pollOf(s) ? s : null }
  const pollLinked = s => !!pollOf(s)?.link && wheelAfter(S.deck.slides, S.deck.slides.indexOf(s))
  function pollState() { const s = pollNow(), st = s && S.polls[s.id]; return s ? { open: st ? st.open : null, sub: st ? pollSub(pollOf(s), st, pollLinked(s)) : '' } : null }
  async function setPoll(s, open, fresh = false) {
    await call('poll_open', { p_quiz: quiz.id, p_slide: s.id, p_open: open, p_new: fresh })
    await loadPolls(); render()
  }
  let pollBusy = false
  async function closePoll() {
    const s = pollNow(); if (!s || pollBusy) return
    pollBusy = true
    try { await setPoll(s, false); setUndo(`${pollName(pollOf(s))} stängdes`, () => setPoll(s, true)); render() } catch {} finally { pollBusy = false }
  }
  // När en slajd visas: öppna dess omröstning om den aldrig har varit öppen, och stäng en som glömts öppen på en annan slajd
  async function pollShown(s) {
    try {
      for (const x of S.deck.slides) if (x !== s && pollOf(x) && S.polls[x.id]?.open) await setPoll(x, false)
      if (pollOf(s) && !S.polls[s.id]) await setPoll(s, true, true)
    } catch {}
  }
  // Steget en slajd börjar på. En fråga som redan är öppen, eller en slajd man backar till, fortsätter där den var.
  const startStep = (s, back) => { const r = roundOf(s); return back || (r && r.status !== 'draft') ? Math.min(steps()[s.id] || 0, stepsIn(s)) : 0 }

  let opening = null   // slajden som är på väg ut, och löftet som är klart när dess fråga har öppnats
  async function showSlide(i, resume = false) {
    const s = S.deck.slides[i]; if (!s) return
    pick = null
    const step = startStep(s, resume || (quiz.display?.mode === 'slide' && i <= slideIdx()))
    sessionStorage.setItem(slideKey, s.id)
    const media = { ...(step ? { step } : {}), ...wheelMedia(s) }
    quiz.display = { mode: 'slide', slide: s.id, ...(Object.keys(media).length ? { media: { slide: s.id, ...media } } : {}) }; keepStep(); render()   // svara direkt i värdvyn, databasen hinner ikapp
    const o = opening = { slide: s.id, p: (async () => { if (await sendSlide(s)) await Promise.all([afterShow(s), pollShown(s)]) })() }
    try { await o.p } finally { if (opening === o) opening = null }
  }
  // Nästa eller förra delmomentet på slajden som visas. Resten av media (en video som spelar) följer med oförändrad.
  async function showStep(k) {
    const s = S.deck.slides[slideIdx()]; if (!s) return
    const was = stepNow(); k = Math.max(0, Math.min(stepsIn(s), k)); if (k === was) return
    const m = quiz.display.media?.slide === s.id ? quiz.display.media : {}
    quiz.display = { mode: 'slide', slide: s.id, media: { ...m, slide: s.id, step: k } }; keepStep(); render()
    if (await sendSlide(s) && !questionSeen(shownSlide(s), was) && questionSeen(shownSlide(s), stepNow())) await afterShow(s)   // nu syns frågan, så timern får starta
  }
  // Ett byte i taget, så att snabba tryck på ett segt nät aldrig kommer fram i fel ordning. Svarar om slajden fortfarande visas.
  async function sendSlide(s) {
    sending++; const nr = ++sent
    let ok = true
    await (showChain = showChain.then(async () => {
      if (nr !== sent || quiz.display?.slide !== s.id) return   // du har redan bläddrat vidare
      try { await call('set_display', { p_quiz: quiz.id, p_display: quiz.display }) } catch { ok = false }
    }))
    sending--
    if (!ok) { await load(); render(); return false }   // slajden kom aldrig fram: visa det som faktiskt syns på storbilden
    return quiz.display?.slide === s.id   // har du redan bläddrat vidare ska den här frågan inte öppnas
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
    let changed = false, opened = false
    try {
      if (r.status === 'draft') {
        const other = S.rounds.find(x => x.status === 'open')
        if (other) { toast(`${other.name} är fortfarande öppen. Stäng den, så öppnas ${r.name} av sig själv.`); return }
        await call('set_round_status', { p_round: r.id, p_status: 'open' })
        r.status = 'open'; changed = opened = true
      }
      const q = questionOf(s)
      const seen = quiz.display?.mode !== 'slide' || quiz.display.slide !== s.id || questionSeen(shownSlide(s), stepNow())   // tiden går inte innan frågan syns
      if (q && seen && !isIdle(q) && !isBetting(q) && !(isTrap(q) && trapOf(q).step < trapOf(q).n) && r.status === 'open' && Number(s.timer) > 0 && !timerOf(q.id) && !cancelled().includes(q.id)) {
        await call('start_timer', { p_question: q.id, p_secs: Number(s.timer) }); changed = true
      }
    } catch {}
    if (changed) { await load(); render() }
    // Lades frågan undan för att en annan öppnades igen står timern stilla. Nu syns frågan, så den får gå vidare.
    if (opened) S.questions.filter(q => q.round_id === r.id && timerState(timerOf(q.id)) === 'pause').forEach(q => parked.add(q.id))
    const q = questionOf(s)
    if (q && parked.has(q.id) && quiz.display?.slide === s.id && questionSeen(shownSlide(s), stepNow())) {
      parked.delete(q.id)
      if (timerState(timerOf(q.id)) === 'pause') { try { await call('timer_ctl', { p_question: q.id, p_action: 'resume' }) } catch {} ; await load(); render() }
    }
  }
  const parked = new Set()   // frågor vars timer stannade när de lades undan

  // Öppna en fråga (eller runda) igen, eller från menyn. Databasen lägger undan den som eventuellt är öppen, så att
  // bara en är öppen åt gången. Storbilden går till frågan, så att den och mobilerna alltid visar samma sak.
  async function openRound(id) {
    const r = S.rounds.find(x => x.id === id); if (!r) return
    const again = r.status === 'closed', other = S.rounds.find(x => x.status === 'open' && x.id !== id)
    const mine = S.questions.filter(q => q.round_id === id)
    const want = mine.find(q => q.id === gsel && view === 'ratt') || mine[0]
    await call('set_round_status', { p_round: id, p_status: 'open' })
    if (again) setCancelled([...new Set([...cancelled(), ...mine.map(q => q.id)])])   // timern startar inte av sig själv en gång till, ni trycker på Starta timer
    await load()
    toast(`${r.solo ? r.name : 'Rundan'} är öppen${other ? `. ${other.name} ${S.rounds.find(x => x.id === other.id)?.status === 'closed' ? 'stängdes' : 'visas senare'}` : ''}`)
    const slides = S.deck.slides, here = slideIdx(), at = slides.findIndex(s => want && questionOf(s)?.id === want.id)
    if (at < 0 || quiz.display?.mode === 'camera') { render(); return }   // kameran får stå kvar tills ni stänger den
    if (view === 'ratt') setView('scen')
    setList(false)
    if (here >= 0 && roundNear(slides[here])?.id === id && slides[here].kind !== 'slide' && (!again || questionOf(slides[here]))) { render(); await afterShow(slides[here]) }
    else await showSlide(at, true)
  }

  // Bläddrar ni vidare från en öppen fråga varnar första trycket. Det andra stänger frågan och går vidare.
  // Finns det fler frågor kvar i rundan bläddrar ni fritt.
  let warned = null, going = false
  function leaving() {
    const o = quiz.display?.mode === 'slide' && S.rounds.find(r => r.status === 'open'), i = slideIdx()
    return o && !S.deck.slides.some((x, k) => k > i && x.kind === 'question' && roundNear(x)?.id === o.id) ? o : null
  }
  async function goTo(n) {
    if (going) return
    const o = n > slideIdx() && S.deck.slides[n] ? leaving() : null
    if (!o) { await showSlide(n); return }
    const age = warned?.id === o.id && warned.slide === quiz.display.slide ? Date.now() - warned.at : Infinity
    if (age < 400) return   // ett dubbeltryck av misstag
    if (age > 5000) { warned = { id: o.id, slide: quiz.display.slide, at: Date.now() }; toast(`${o.name} är öppen. Tryck igen för att stänga den och gå vidare.`); return }
    await closeAndShow(o.id, n)
  }
  async function closeAndShow(id, n) {
    warned = null; going = true
    try { await closeRound(id); if (S.rounds.find(r => r.id === id)?.status === 'closed') await showSlide(n) } finally { going = false }
  }

  const teamName = id => S.teams.find(t => t.id === id)?.name || 'Ett lag'
  function buzzPanel(q) {
    const B = buzzInfo(S.buzz, q.id), write = q.layout.buzz.mode === 'write'
    const row = (x, i) => {
      const a = S.answers.find(a => a.team_id === x.team_id && a.question_id === q.id), txt = write && a?.locked_at ? a.vals?.[0] || '' : ''
      const t = S.teams.find(t => t.id === x.team_id)
      return `<li class="${x === B.turn ? 'turn' : ''}">${flagSVG(t?.flag, t?.name, 'fchip')}<b>${esc(teamName(x.team_id))}${txt ? ` <span>“${esc(txt)}”</span>` : ''}</b>
        <span>${x.result === 'right' ? '<b class="kok">Rätt</b>' : x.result === 'wrong' ? '<b class="kbad">Fel</b>' : fmtMs(x.ms)}</span></li>` }
    const auto = write && B.turn && autoAt[`${q.id}:${B.turn.team_id}`] && !noAuto.has(`${q.id}:${B.turn.team_id}`)
    return `<h3>Kön till spaken <small>${write ? 'Skriv först' : 'Ropa ut'}</small></h3>
      ${B.queue.length ? `<ol class="kque">${B.queue.map(row).join('')}</ol>` : `<p class="mut">${B.open ? 'Ingen har dragit än.' : 'Spaken är låst tills du släpper den.'}</p>`}
      ${auto ? '<p class="mut">Appen kollar svaret…</p>' : ''}
      ${B.last ? `<button class="link" data-act="bzundo" data-q="${q.id}">Ångra senaste ${B.last.result === 'right' ? 'Rätt' : 'Fel'}</button>` : ''}
      ${B.open ? `<button class="${armed['bz' + q.id] ? 'veto small' : 'link'}" data-act="bzreset" data-q="${q.id}">${armed['bz' + q.id] ? 'Säker? Kön töms' : 'Lås spaken och töm kön'}</button>` : ''}`
  }
  // ---------- Trappan ----------
  // En ledtråd i taget: den gula knappen, klickern eller högerpilen visar nästa. Är det en låt spelas den så långt som steget säger.
  const trapOf = q => trapView(q, S.trap, id => { const t = S.teams.find(t => t.id === id); return t ? flagSVG(t.flag, t.name, 'fchip') : '' })
  const trapLocked = q => S.teams.length > 0 && S.teams.every(t => progress(t, q).ok)
  const trapClue = (q, k) => S.facit[q.round_id]?.[q.id]?.[k]   // k = 1 är första ledtråden
  const clueTxt = (q, k) => { const c = trapClue(q, k); return c?.t || (c?.s ? secTxt(c.s) : q.layout.trap.mode === 'img' ? (k === q.layout.trap.n ? 'Hela bilden' : k === 1 ? 'Suddig bild' : 'Lite skarpare bild') : '') }
  const slideOf = q => S.deck.slides.find(s => questionOf(s)?.id === q.id)
  const snip = (q, k) => { const s = trapClue(q, k)?.s, sl = slideOf(q); if (s && sl) mixer().command({ cmd: 'snip', id: 't' + sl.id, v: s }) }
  // Trappan på slajden som syns, om det finns fler ledtrådar att visa
  function trapLeft() {
    const q = quiz.display?.mode === 'slide' && questionOf(S.deck.slides[slideIdx()])
    return q && isTrap(q) && S.trap && qRound(q).status === 'open' && timerState(timerOf(q.id)) !== 'done' && trapOf(q).step < trapOf(q).n ? q : null
  }
  // Trycker man innan frågan har hunnit öppnas väntar trycket in den, i stället för att tappas bort
  const trapSoon = () => { const q = quiz.display?.mode === 'slide' && opening?.slide === quiz.display.slide && questionOf(S.deck.slides[slideIdx()]); return !!q && isTrap(q) && qRound(q).status === 'draft' }
  async function trapReady() { if (trapSoon()) await opening.p.catch(() => {}); return trapLeft() }
  let clueBusy = false
  async function nextClue(q) {
    const { step, n } = trapOf(q); if (clueBusy || step >= n) return
    clueBusy = true
    try {
      if (await trapStep(q.id, step, step + 1) !== step + 1) return
      const inf = S.trap.info[q.id]; if (inf) Object.assign(inf, { step: step + 1, clues: [...inf.clues.slice(0, step), trapClue(q, step + 1)] })
      snip(q, step + 1)
      setUndo(`Ledtråd ${step + 1} visades`, async () => { if (timerOf(q.id) && step + 1 === n) await call('timer_ctl', { p_question: q.id, p_action: 'cancel' }); await trapStep(q.id, step + 1, step) })
      render()
      if (step + 1 === n && quiz.display?.mode === 'slide') await afterShow(S.deck.slides[slideIdx()])   // sista ledtråden: nu får slajdens timer starta
    } catch {} finally { clueBusy = false; await load(); render() }
  }
  // Avslöjandet går nerför trappan igen, men bara så långt som den kom under frågan. 0 = visa svaret direkt
  const trapWalk = q => isTrap(q) ? trapOf(q).step : 0
  // Steget som visas just nu i avslöjandet av frågan, eller 0
  const walkStep = q => quiz.display?.mode === 'reveal' && quiz.display.question === q.id && isTrap(q) ? Number(quiz.display.step) || 0 : 0
  function trapPanel(q) {
    const v = trapOf(q), left = trapLeft(), k = v.step
    return `<h3>Ledtrådarna <small>${k} av ${v.n} har visats</small></h3>
      <ol class="kque ktrap">${Array.from({ length: v.n }, (_, i) => `<li class="${i + 1 === k ? 'turn' : i + 1 < k ? 'was' : ''}"><span class="ktp">${trapPts(v.n, i + 1)} p</span><b>${esc(clueTxt(q, i + 1))}</b><span class="ktf">${v.locks.filter(x => x.step === i + 1).map(x => v.flag(x.team_id)).join('')}</span></li>`).join('')}</ol>
      ${v.mode === 'snd' && k ? `<button class="ksec" data-act="tpsnip" data-q="${q.id}">Spela klippet igen</button>` : ''}
      ${left && k && trapLocked(q) ? `<button class="ksec" data-act="trap" data-q="${q.id}">Visa nästa ledtråd ändå</button>` : ''}`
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

  const MODE_TXT = { lobby: 'QR-koden', slide: 'presentationen', status: 'rundstatus', grading: 'att värdarna rättar', reveal: 'ett facit', scores: 'ställningen', podium: 'prispallen', camera: 'kameran' }

  const fx2 = v => String(Number(v)).replace('.', ',')
  const grade = (t, q) => S.grades.find(x => x.team_id === t.id && x.question_id === q.id)
  // Satsa: insatsen läggs ovanpå frågans vanliga poäng
  const stakeOf = (t, q) => q?.bet?.shown ? S.stakes.find(x => x.team_id === t.id && x.question_id === q.id)?.stake ?? 0 : 0
  const withStake = (t, q, p) => p + (q?.bet ? betDelta(stakeOf(t, q), p, fullPoints({ ...q, facit: S.facit[q.round_id]?.[q.id] })) : 0)
  const total = t => S.grades.filter(g => g.team_id === t.id && g.graded).reduce((s, g) => s + withStake(t, S.questions.find(q => q.id === g.question_id), Number(g.points)), 0) + S.bonuses.filter(b => b.team_id === t.id).reduce((s, b) => s + Number(b.points), 0)

  // Livefrågan: utkastet, lagen som är uppe, och frågan så som den syns på slajden när den är skickad
  const draftOf = q => pane.draft(q.id, S.live[q.id]?.data)
  const upOf = q => (S.live[q.id]?.up || []).filter(id => S.teams.some(t => t.id === id))
  const noFacit = q => !!q.live?.sent && !liveFacit(draftOf(q))
  const betOn = s => { const q = s?.q?.bet ? questionOf(s) : null; return isBetting(q) && qRound(q)?.status !== 'closed' ? q : null }
  const shownSlide = s => {
    const b = betOn(s); if (b) return betSlide(s, b.bet)
    if (wheelOf(s)) return withFields(s, quiz.display?.media?.slide === s.id ? quiz.display.media : { slide: s.id, ...wheelMedia(s) })   // fälten kan komma från åsikterna
    // Trappan: så långt som den har kommit. Innan frågan har öppnats syns alla ledtrådar, bara för er.
    if (s?.q?.kind === 'trap') { const q = questionOf(s); return q && isTrap(q) && S.trap && qRound(q).status !== 'draft' ? { ...s, items: s.items.map(it => it.trap ? { ...it, trap: { ...it.trap, view: trapOf(q) } } : it) } : s }
    const q = s?.q?.kind === 'live' ? questionOf(s) : null; return q?.live?.sent ? liveSlide(s, q) : s
  }
  // Facit till en livefråga kan ändras när som helst, så det tas alltid från utkastet
  function syncLiveFacit() {
    for (const q of S.questions) if (q.live?.sent && S.facit[q.round_id]) { const d = draftOf(q), all = liveFacits(d); S.facit[q.round_id][q.id] = q.kind === 'mc' ? liveFacit(d) : [all.length > 1 ? all : all[0] || ''] }
  }
  function liveNow() {
    const q = questionOf(S.deck.slides[liveOrPrep()]), a = activeQ()
    return q?.live && qRound(q).status !== 'closed' ? q : a?.live ? a : null
  }
  // En till: när livefrågan på storbilden är stängd går det att lägga till en ny direkt efter, så länge det inte redan ligger en där
  const moreOf = q => {
    if (view === 'ratt' || quiz.display?.mode !== 'slide' || listOpen() || !q?.live || qRound(q).status !== 'closed') return false
    const next = S.questions.filter(x => x.round_id === q.round_id).at(-1).nr + 1, n = S.questions.find(x => x.nr === next)
    return !(n?.live?.extra && qRound(n).status === 'draft')
  }
  // En livefråga som stängdes innan den hann skickas: visa vägen tillbaka, i stället för att skrivrutan bara är borta
  const shutPanel = document.createElement('div'); shutPanel.className = 'lvshut'
  function drawLive() {
    const q = liveNow(), el = document.getElementById('klive')
    const x = q ? null : questionOf(S.deck.slides[liveOrPrep()]), shut = x && quiz.display?.mode === 'slide' && isIdle(x) && liveAsk(draftOf(x)) !== 'none' ? x : null
    // På mobilen ligger skrivrutan överst tills frågan är skickad. Den flyttas inte medan någon skriver i den.
    document.body.classList.toggle('kwrite', !!shut || (!!q && (!q.live.sent || (document.body.classList.contains('kwrite') && el.contains(document.activeElement)))))
    if (shut) {
      const r = qRound(shut), a = armed['re' + r.id]
      const html = `<h3>${esc(shut.live.title)} är stängd</h3><p>Ingen fråga skickades till lagen. Öppna igen för att skriva den.</p><button class="${a ? 'veto' : 'pri'}" data-act="reopen" data-r="${r.id}">${a ? 'Säker? Tryck igen' : `Öppna ${thing(r)} igen`}</button>`
      if (shutPanel.dataset.h !== html) { shutPanel.dataset.h = html; shutPanel.innerHTML = html }
      pane.flush(); slot('klive', shutPanel); return
    }
    if (!q) { if (el.firstChild) { pane.flush(); el.replaceChildren() } return }
    pane.update({ question: q, data: S.live[q.id]?.data, up: upOf(q), open: qRound(q).status === 'open', armed: armed['lb' + q.id],
      given: new Map(S.bonuses.filter(b => b.question_id === q.id).map(b => [b.team_id, Number(b.points)])),
      teams: S.teams.map(t => ({ id: t.id, name: t.name, flagHTML: flagSVG(t.flag, t.name, 'fchip') })) })
    slot('klive', pane.panel)
  }

  // Ett lag som kom med efter att frågan stängdes har inget svar att rätta och ska inte hålla kvar frågan
  const allGraded = q => S.teams.every(t => { const g = grade(t, q); return !g || g.graded })
  const done = q => isIdle(q) ? qRound(q).status === 'closed' : !!q.revealed_at && allGraded(q)   // en livefråga utan fråga har inget att rätta

  // Svar som appen är osäker på: ett godkänt stavfel, eller något som liknar facit utan att räknas som rätt.
  // De visas överst i rättningen. Resten är självklara. Svarar med varför, eller null.
  const like = (x, f) => { const a = norm(x), b = norm(f); return !!a && !!b && (a !== b) && ((a.length > 2 && b.includes(a)) || (b.length > 2 && a.includes(b)) || lev(a, b) / Math.max(a.length, b.length) <= 0.4) }
  function doubt(q, t, facit) {
    const g = grade(t, q), f = g?.final
    if (isBuzz(q)) { const m = buzzInfo(S.buzz, q.id), me = m.queue.find(x => x.team_id === t.id); return me && !me.result && !m.right ? 'Drog i spaken men blev inte bedömt' : null }
    if (!f || !facit || q.kind !== 'text' || isPin(q) || isSld(q) || isOrd(q) || isPair(q)) return null
    const s = suggest(q, f, facit)
    if (/Stavfel/.test(s.note)) return 'Troligt stavfel'
    const near = isSeg(q) ? segMatch(q, f, facit).some((row, r) => row.cells.some((c, j) => !c.ok && altsOf(facit[row.to * row.cells.length + j]).some(x => like(f[r * row.cells.length + j], x))))
      : isBrain(q) ? (s.list || []).some((x, i) => s.brain.of[i] < 0 && facit.some((y, j) => s.brain.hits[j] < 0 && like(x, y)))
      : q.fields.some((_, k) => altsOf(facit[k]).some(x => like(f[k], x)) && !close(f[k], facit[k]).ok)
    return near ? 'Liknar facit, men räknas inte som rätt' : null
  }

  // En fråga med facit och alla lagens svar, de tveksamma först.
  function gradeBody(r, q) {
    const facit = S.facit[r.id]?.[q.id]
    const mx = isBrain(q) || isMulti(q) || isTrap(q) ? maxPoints(q, facit) : q.kind === 'text' && !isPin(q) ? q.fields.length : 1, steps = []
    for (let x = 0; x <= mx; x += 0.5) steps.push(x)   // en knapp per halvpoäng, bara vid högst 2 poäng. Fler tar all bredd från lagets svar, så då visas −½ och +½
    const nf = noFacit(q), locked = done(q) && !unlocked[q.id], big = layoutNow() !== 'desk'   // big = platta eller mobil: större knappar
    const facitTxt = facit == null ? '?' : q.kind === 'mc' ? listTxt(facit) : isPin(q) ? `punkten på bilden (gröna ringen ${fx2(facit[2])} %, gula ${fx2(facit[3])} % av bredden)` : isSld(q) ? `${sldFmt(q.layout, facit[0])} (±${sldFmt(q.layout, facit[1], true)} hel poäng, ±${sldFmt(q.layout, facit[2], true)} halv)` : q.layout ? linesTxt(q.layout, facit.map(facitAll), big ? '\n' : '  ') : facit.map(facitAll).join(' · ')
    const why = S.teams.map(t => doubt(q, t, facit)), pick = (rows, on) => rows.filter((_, i) => !!why[i] === on)
    const groups = rows => { const a = pick(rows, true), b = pick(rows, false)
      return `${a.length ? `<h3 class="gh">Behöver dina ögon</h3>${a.map((x, i) => x.replace('class="gr', `data-why="${why.filter(Boolean)[i]}" class="gr hot`)).join('')}` : ''}
        ${b.length ? `<h3 class="gh">${nf ? 'Lagens svar' : a.length ? 'De här är självklara, redan ifyllda' : 'Allt är självklart och redan ifyllt'}</h3>${b.join('')}` : ''}` }
    const body = `
      ${q.live && !locked ? liveFacitEdit(q) : pairPics(q) && facit ? `<div>Facit:${pairFacitHTML(q, facit)}</div>` : hasPics(q) && facit ? `<div>Facit:${chipsHTML(q, [facit].flat())}</div>` : `<p${big && facitTxt.includes('\n') ? ' class="flines"' : ''}>Facit: <b>${esc(facitTxt) || 'inget'}</b></p>`}
      ${isPin(q) && facit ? `<div class="pingrade">${pinBoardHTML(q.layout, facit, S.teams.map(t => { const f = grade(t, q)?.final; return { label: t.name, x: f?.[0], y: f?.[1] } }))}</div>` : ''}
      ${groups(S.teams.map(t => {
        const g = grade(t, q), s = sugg(q, t, g, facit)
        const cur = g?.graded ? Number(g.points) : null
        if (isBuzz(q)) return buzzGrade(q, t, g, s, cur, locked, big)
        if (isSeg(q)) return segGrade(q, t, g, s, cur, mx, locked)
        if (isBrain(q)) return brainGrade(q, t, g, s, cur, mx, locked, facit || [])
        const top = isTrap(q) && g?.final ? trapFull(q, g.final) : mx   // i Trappan beror det på när laget låste
        const parts = hasParts(q) && !isAllOrd(q) && g?.final?.some(x => String(x).trim())
        return `<div class="gr"><div><b>${esc(t.name)}</b>${parts ? partGrade(q, t, g, facit, locked) : q.layout?.mc && g?.final && facit ? chipsHTML(q, [g.final].flat(), facit) : `<div>${esc(show(q, g?.final ?? null))}</div>`}
            <small>${g?.graded ? 'Rättat' : nf ? 'Väntar på facit' : `Förslag: ${fx(s.points)} p`}${!nf && s.note && s.note !== 'Blankt' ? ' · ' + esc(s.note) : ''}</small>${q.bet ? betLine(t, q, cur ?? s.points) : ''}</div>
          ${top > 2 ? halfBtns(q, t, g, cur ?? s.points, top, locked, true) : `<div class="pts">${steps.filter(x => x <= top).map(x => `<button class="${x === cur ? 'on' : ''}${!g?.graded && !nf && x === s.points ? ' sug' : ''}" data-act="pt" data-t="${t.id}" data-q="${q.id}" data-v="${x}" aria-label="${fx(x)} poäng" ${locked ? 'disabled' : ''}>${fx(x)}</button>`).join('')}</div>`}</div>`
      }))}
      ${isTrap(q) && q.layout.trap.mode === 'snd' ? `<button class="sec" data-act="tpall" data-q="${q.id}">Spela eller pausa låten</button>` : ''}`
    return { facitTxt, body }
  }

  // Satsa: ni sätter frågans vanliga poäng som alltid, och appen lägger till eller drar av insatsen
  function betLine(t, q, p) {
    const n = stakeOf(t, q), sum = withStake(t, q, p)
    return `<small class="betline">${stakeTxt(n)}${n ? `. Ger <b>${sum > 0 ? '+' : ''}${fx(sum)} p</b> med insatsen` : ''}</small>`
  }

  // Livefrågans facit går att skriva och ändra mitt i rättningen
  function liveFacitEdit(q) {
    const d = draftOf(q), f = liveFacit(d)
    const pickOne = q.kind === 'mc' ? `<div class="lvright">${liveOptions(d).map(o => `<button data-act="lright" data-q="${q.id}" data-v="${esc(o)}" aria-pressed="${o === f}">${esc(o)}</button>`).join('')}</div>`
      : `<input id="lf-${q.id}" data-own="facit" data-q="${q.id}" maxlength="200" autocomplete="off" value="${esc(d.facit || '')}" placeholder="Skriv rätt svar" aria-label="Rätt svar">${pane.alts(q.id, d).map(k =>
          `<div class="lvalt"><input id="lf-${q.id}-${k}" data-own="${k}" data-q="${q.id}" maxlength="200" autocomplete="off" value="${esc(d[k] || '')}" placeholder="Också rätt" aria-label="Också rätt svar"><button data-act="laltdel" data-q="${q.id}" data-v="${k}" aria-label="Ta bort svaret">×</button></div>`).join('')}${pane.alts(q.id, d).length < 10 ? `<button class="link" data-act="lalt" data-q="${q.id}">+ Godkänn också</button>` : ''}`
    return `<div class="lvfacit${f ? '' : ' todo'}"><p>${f ? 'Facit' : `Facit saknas. ${q.kind === 'mc' ? 'Tryck på det rätta svaret' : 'Skriv rätt svar'}, så föreslår appen poäng.`}</p>${pickOne}</div>`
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
  const partBtn = (q, t, k, m, text, facitTxt, typo, locked, html = '') => `<button class="sgc ${markCls(m)}${typo ? ' typo' : ''}" data-act="part" data-t="${t.id}" data-q="${q.id}" data-k="${k}"
      title="${facitTxt ? `Facit: ${esc(facitTxt)}. ` : ''}Klicka för rätt, halvt rätt eller fel" aria-label="${esc(text)}: ${markWord(m)}. Klicka för att ändra" ${locked ? 'disabled' : ''}><b>${markSign(m)}</b> ${html || esc(text)}${m < 1 && facitTxt && layoutNow() !== 'desk' ? `<small>${esc(facitTxt)}</small>` : ''}</button>`   // på en platta finns ingen muspekare att hålla över, så facit står i rutan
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
        return partBtn(q, t, k, M[k], f[k] || '–', facitAll(facit[row.to * nc + j]), c.ok && !c.exact && M[k] === 1, locked) }).join('')}`).join('')}</div>${locked ? '' : PART_HINT}`
    return `<div class="gr segr"><div><b>${esc(t.name)}</b> ${gradeInfo(g, s)}${grid}</div>
      ${halfBtns(q, t, g, cur ?? s.points, mx, locked)}</div>`
  }

  // Ordning och fritext med flera fält: en knapp per del, och poängknapparna bredvid
  function partGrade(q, t, g, facit, locked) {
    if (isPair(q)) return `<div class="bchips">${marks(q, g, facit).map((m, k) => { const v = g.final[k]
      return partBtn(q, t, k, m, `${q.fields[k]}: ${v || 'ingen linje'}`, facit?.[k], false, locked, `${leftPic(q, k)}${esc(leftText(q, k))} – ${v ? rightPic(q, v) + esc(rightText(q, v)) : 'ingen linje'}`) }).join('')}</div>${locked ? '' : PART_HINT}`
    return `<div class="bchips">${marks(q, g, facit).map((m, k) => partBtn(q, t, k, m, isOrd(q) ? `${k + 1}. ${g.final[k] || '–'}` : `${q.fields[k]}: ${g.final[k] || '–'}`, facitAll(facit?.[k]), false, locked)).join('')}</div>${locked ? '' : PART_HINT}`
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
  const openCard = (r, qs) => `
      <div class="scroll"><table><thead><tr><th>Lag</th>${qs.map(q => `<th>F${q.nr}</th>`).join('')}</tr></thead>
      <tbody>${S.teams.map(t => `<tr><td>${esc(t.name)}</td>${qs.map(q => cell(r, q, t)).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="mut">Svaren är dolda tills ${thing(r)} stängs.</p>`

  function cell(r, q, t) {
    if (r.status === 'closed') {
      const f = S.grades.find(x => x.team_id === t.id && x.question_id === q.id)?.final
      if (f == null) return '<td class="mut">Blankt</td>'
      if (isTrap(q)) return `<td>${esc(f[0])} (${trapFull(q, f)} p)</td>`
      return `<td>${esc(Array.isArray(f) ? f.filter(Boolean).join(' · ') : f)}</td>`
    }
    if (isBetting(q)) return progress(t, q).ok ? '<td class="s-L">Har satsat</td>' : '<td class="mut">–</td>'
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

  const moveTo = {}   // vald destination per person, så valet överlever en omritning

  // ---------- Rättningen, en fråga i taget ----------
  // När rättningen öppnas väljs frågan av gradeStart i nextstep.js: den ni är på, eller på slutet den första orättade.
  // Sedan ligger valet kvar tills du byter själv, så att inget hoppar undan under fingret.
  let gsel = null
  const qRound = q => S.rounds.find(r => r.id === q.round_id)
  const gradeList = () => S.rounds.flatMap(r => S.questions.filter(q => q.round_id === r.id))
  function gradeNow() {
    const list = gradeList()
    let q = list.find(x => x.id === gsel)
    if (!q) {
      const qs = qsNow(), id = gradeStart({ qs, slides: S.deck.slides.map(s => { const x = questionOf(s); return { q: x && qs.find(q => q.id === x.id) } }),
        i: liveOrPrep(), rounds: S.rounds, mode: quiz.display?.mode, line: lineAt(S.deck) })?.id
      q = list.find(x => x.id === id) || list[0]
    }
    gsel = q?.id || null
    return { list, q, i: list.indexOf(q) }
  }
  function gradeView() {
    const { list, q, i } = gradeNow()
    if (!q) return '<p class="kempty">Inga frågor än. Bygg dem i presentationen, så dyker de upp här.</p>'
    const r = qRound(q), qs = S.questions.filter(x => x.round_id === r.id), disp = quiz.display || {}
    const shown = disp.mode === 'reveal' && disp.question === q.id, fin = r.status === 'closed' && done(q)
    const left = r.status === 'closed' ? leftOf(q) : 0, ended = S.rounds.every(r => r.status === 'closed')
    const all = qsNow(), held = ended && heldBack(all, all.find(x => x.id === q.id))   // tidigare frågor väntar på att avslöjas
    const state = x => { const st = qRound(x).status, n = st === 'closed' && leftOf(x) ? doubts(x) : 0
      return isIdle(x) && st === 'closed' ? ['fin', 'bara poäng', 'poäng'] : st === 'draft' ? ['draft', 'inte öppnad', '–'] : st === 'open' ? ['open', 'öppen', 'öppen'] : done(x) ? ['fin', 'rättad och avslöjad', 'visad']
        : noFacit(x) && leftOf(x) ? ['todo', 'facit saknas', 'facit?'] : n ? ['todo', `${n} svar att kolla`, `kolla ${n}`] : leftOf(x) ? ['todo', 'att godkänna', 'ifylld'] : ['fin', 'rättad', 'rättad'] }
    const strip = `<div class="gstrip" data-keep="gstrip" role="group" aria-label="Välj fråga">${list.map((x, n) => { const [c, w, txt] = state(x)
      return `<button class="gq${c}${x === q ? ' on' : ''}${n && x.round_id !== list[n - 1].round_id && !(qRound(x).solo && qRound(list[n - 1]).solo) ? ' gap' : ''}" data-act="gsel" data-q="${x.id}" aria-pressed="${x === q}" aria-label="Fråga ${x.nr}, ${w}"><b>F${x.nr}</b><small>${txt}</small></button>` }).join('')}</div>`
    const again = armed['re' + r.id]
    const given = S.bonuses.filter(b => b.question_id === q.id)
    const card = r.status === 'closed' && isIdle(q) ? `<p>Ingen fråga skickades, så det finns inget att rätta.</p>
        ${given.length ? `<p>Bonus: ${given.map(b => `${esc(teamName(b.team_id))} +${fx(Number(b.points))} p`).join(', ')}</p>` : ''}
        <div class="kmore"><button class="${again ? 'veto' : 'link'}" data-act="reopen" data-r="${r.id}">${again ? 'Säker? Tryck igen för att öppna' : `Öppna ${thing(r)} igen för lagen`}</button></div>`
      : r.status === 'closed' ? `${gradeBody(r, q).body}
        <div class="kmore">${walkStep(q) ? '<button class="sec" data-act="pline" data-k="0">Hoppa direkt till svaret</button>' : ''}${left && ended && !held ? `<button class="sec" data-act="accept" data-r="${r.id}" data-q="${q.id}">Godkänn utan att avslöja</button>` : ''}
          ${(!ended || held) && !fin ? `<button class="sec" data-act="reveal" data-q="${q.id}">Avslöja redan nu</button>` : ''}
          ${fin && !shown ? `<button class="sec" data-act="reveal" data-q="${q.id}">Visa igen på storbilden</button>` : ''}
          ${fin ? unlocked[q.id] ? `<button class="sec" data-act="relock" data-q="${q.id}">Klar, lås igen</button>` : `<button class="sec" data-act="unlock" data-q="${q.id}">Lås upp för att ändra</button>` : ''}
          <button class="${again ? 'veto' : 'link'}" data-act="reopen" data-r="${r.id}">${again ? 'Säker? Tryck igen för att öppna' : `Öppna ${thing(r)} igen för lagen`}</button></div>`
      : r.status === 'open' ? openCard(r, qs)
        : `<p class="mut">${r.solo ? 'Frågan' : 'Rundan'} är inte öppnad än. Den öppnas av sig själv när du visar den på storbilden.</p>`
    return `${strip}<section class="gcard" data-gq="${q.id}"><h2>${q.nr}. ${esc(stripNo(q.label))}</h2>${r.solo ? '' : `<p class="mut small">${esc(r.name)}</p>`}${card}</section>`
  }
  const leftOf = q => S.teams.filter(t => { const g = grade(t, q); return g && !g.graded }).length
  const doubts = q => S.teams.filter(t => doubt(q, t, S.facit[q.round_id]?.[q.id])).length

  // ---------- Lagen just nu ----------
  const alive = m => !m.ashore && Date.parse(m.last_seen) > Date.now() + S.toff - 60000
  // Frågan som lagen svarar på: den på slajden, annars den ensamma fråga som är öppen
  function activeQ() {
    const r = S.rounds.find(r => r.status === 'open'); if (!r) return null
    const q = questionOf(S.deck.slides[liveOrPrep()])
    return q?.round_id === r.id ? q : r.solo ? S.questions.find(q => q.round_id === r.id) : null
  }
  const liveOrPrep = () => quiz.display?.mode === 'slide' ? slideIdx() : prepIdx()
  // Hur långt ett lag har kommit på en fråga: { t: text, ok: klart }
  function progress(t, q) {
    if (isIdle(q)) return { t: upOf(q).includes(t.id) ? 'På scenen' : 'Väntar på frågan', up: upOf(q).includes(t.id) }
    if (isBetting(q)) {
      const n = S.bets.filter(b => b.team_id === t.id && b.question_id === q.id).length, on = S.members.filter(m => m.team_id === t.id && alive(m)).length
      const ok = S.stakes.some(x => x.team_id === t.id && x.question_id === q.id) || n > 0 && n >= on
      return { t: ok ? 'Har satsat' : n ? `${n} av ${Math.max(on, n)} har satsat` : 'Funderar på insatsen', ok }
    }
    const a = S.answers.find(a => a.team_id === t.id && a.question_id === q.id), n = S.votes.filter(v => v.team_id === t.id && v.question_id === q.id).length
    if (a?.locked_at) { const l = isTrap(q) && trapOf(q).locks.find(x => x.team_id === t.id); return { t: l ? `Låste på ${trapPts(q.layout.trap.n, l.step)} p` : 'Klara', ok: true } }
    if (isTrap(q) && !trapOf(q).step) return { t: 'Väntar på ledtråden' }
    if (q.kind === 'mc') {
      const on = S.members.filter(m => m.team_id === t.id && alive(m)).length
      return n && n >= on ? { t: 'Klara', ok: true } : { t: n ? `${n} av ${Math.max(on, n)} har röstat` : 'Läser frågan' }
    }
    const k = (a?.vals || []).filter(v => String(v).trim()).length
    if (isBrain(q)) return { t: k ? `${k} förslag` : 'Läser frågan' }
    return { t: k ? 'Har börjat svara' : n ? 'Röstar på förslag' : 'Läser frågan' }
  }
  // De som har bett om att få gå med. Den som fått nej ligger kvar, så att ni kan släppa in hen ändå.
  const asksOf = t => (S.asks || []).filter(r => r.team_id === t.id)
  async function loadAsks() {
    S.askStale = false
    const { data, error } = await sb.rpc('quiz_requests', { p_quiz: quiz.id })
    if (error) { S.askStale = true; return }
    S.asks = data?.asks || []; S.goneTeams = data?.gone || []; render()
  }
  function asksHTML(t) {
    const list = asksOf(t); if (!list.length) return ''
    return `<section><h3>Vill gå med</h3>${list.map(r => {
      const no = r.status === 'no', what = r.back ? `Vill tillbaka till sin plats på en ny telefon${r.here ? '. Platsen används på en annan telefon just nu' : ''}` : 'Vill gå med i laget'
      return line(esc(r.name), no ? `${r.by === 'Värdarna' ? 'Ni sa nej' : `${esc(r.by)} sa nej`}. Du kan släppa in ändå` : what,
        `${no ? '' : `<button class="sec" data-act="askno" data-v="${r.id}">Nej</button>`}<button class="pri" data-act="askyes" data-v="${r.id}">Släpp in</button>`) }).join('')}</section>`
  }
  function teamRow() {
    if (!S.teams.length) return '<p class="mut knoteam">Inga lag än. De dyker upp här när de skannar QR-koden.</p>'
    const q = activeQ(), started = S.rounds.some(r => r.status !== 'draft'), open = S.rounds.find(r => r.status === 'open'), scored = S.grades.some(g => g.graded) || S.bonuses.length > 0
    const B = q && isBuzz(q) ? buzzInfo(S.buzz, q.id) : null
    return S.teams.map(t => {
      const ms = S.members.filter(m => m.team_id === t.id), on = ms.filter(alive).length
      let c = '', txt = on === ms.length ? `${ms.length} ombord` : `${on} av ${ms.length} mobiler igång`
      if (!started) txt = t.flag_ready ? 'Redo, flaggan är hissad' : 'Gör sin flagga'
      else if (B) {
        const m = B.queue.find(x => x.team_id === t.id)
        txt = m ? m.result === 'right' ? 'Svarade rätt' : m.result === 'wrong' ? 'Svarade fel' : m === B.turn ? 'Har turen' : `Drog på ${fmtMs(m.ms)}` : 'Redo vid spaken'
        c = m && m === B.turn ? 'turn' : ''
      } else if (q) { const p = progress(t, q); txt = p.t; c = p.ok ? 'fin' : p.up ? 'turn' : '' }
      else if (open) { const qs = S.questions.filter(q => q.round_id === open.id && !isIdle(q)), n = qs.filter(q => progress(t, q).ok).length; txt = `${n} av ${qs.length} svar klara`; c = n === qs.length ? 'fin' : '' }
      if (ms.length && !on) { c = 'off'; txt = 'Ingen mobil är igång' }
      const w = asksOf(t).filter(r => r.status === 'waiting')
      if (w.length) txt = w.length === 1 ? `${w[0].name} vill gå med` : `${w.length} vill gå med`
      return `<div class="kteam ${c}"><button class="ktm" data-act="team" data-t="${t.id}">${flagSVG(t.flag, t.name, 'fchip')}<b>${esc(t.name)}</b><span class="kpt">${scored ? `${fx(total(t))} p` : ''}</span><small>${esc(txt)}</small></button>${bonusBtn(t)}</div>` }).join('')
  }

  // ---------- Bonuspoäng ----------
  const bonusBtn = t => `<button class="kbon" data-act="bonus" data-t="${t.id}" aria-label="Ge bonus till ${esc(t.name)}">+ Bonus</button>`
  // Rutan där poängen väljs. Bonusen syns på storbilden direkt och går att ta bort härifrån när som helst.
  function bonusHTML(t) {
    const p = sheet.pts, list = S.bonuses.filter(b => b.team_id === t.id)
    const from = b => stripNo(S.questions.find(q => q.id === b.question_id)?.live?.title || '')
    return `${head(`${flagSVG(t.flag, t.name, 'fchip')}Bonus till ${esc(t.name)}`)}
      <section><div class="kbpts">${[1, 2, 3, 5].map(v => `<button data-act="bpts" data-v="${v}" aria-pressed="${v === p}">+${v}</button>`).join('')}</div>
        <div class="kbstep"><button class="sec" data-act="bpts" data-v="${p - 0.5}" aria-label="En halv poäng mindre" ${p <= 0.5 ? 'disabled' : ''}>−½</button><b aria-live="polite">+${fx(p)} p</b><button class="sec" data-act="bpts" data-v="${p + 0.5}" aria-label="En halv poäng mer" ${p >= 10 ? 'disabled' : ''}>+½</button></div>
        <button class="kgive" data-act="bgive" data-t="${t.id}">Ge +${fx(p)} till ${esc(t.name)}<small>Syns på storbilden direkt</small></button></section>
      ${list.length ? `<section><h3>Bonus hittills</h3>${list.map(b => { const k = 'bd' + b.batch + t.id
        return line(`+${fx(Number(b.points))} p`, [esc(from(b)), new Date(b.at).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(', '), `<button class="${armed[k] ? 'veto' : 'sec'}" data-act="bdrop" data-t="${t.id}" data-v="${b.batch}">${armed[k] ? 'Säker? Tryck igen' : 'Ta bort'}</button>`) }).join('')}</section>` : ''}`
  }
  async function giveBonus(teams, points, question = null) {
    const batch = uid(), who = names(teams.map(t => t.name))
    try { await call('give_bonus', { p_quiz: quiz.id, p_batch: batch, p_teams: teams.map(t => t.id), p_points: points, p_question: question }) } catch { await load(); render(); return false }
    setUndo(`+${fx(points)} till ${who}`, () => call('drop_bonus', { p_quiz: quiz.id, p_batch: batch }))
    toast(`+${fx(points)} bonus till ${who}`)
    await load(); render()
    return true
  }

  // ---------- Det storbilden visar, i litet format ----------
  const mini = { klv: createPlayer(), klv2: createPlayer() }, miniWheel = { klv: createSpinner(), klv2: createSpinner() }
  function preview() {
    const mode = quiz.display?.mode || 'lobby', text = (h, p = '') => `<div class="kpv"><h2>${esc(h)}</h2>${p ? `<p>${esc(p)}</p>` : ''}</div>`
    const row = (t, c, x) => `<li class="${c}">${flagSVG(t.flag, t.name, 'fchip')}<b>${esc(t.name)}</b><span>${esc(x)}</span></li>`
    if (mode === 'slide') {
      const s = S.deck.slides[slideIdx()], q = questionOf(s), t = q && S.timers.find(t => t.q === q.id && ['run', 'pause'].includes(timerState(t)))
      return s ? `${slideHTML(shownSlide(s))}${t ? `<span class="kclk tleft" data-q="${t.q}"></span>` : ''}` : text('Slajden finns inte längre')
    }
    if (mode === 'lobby') return `<div class="kpv"><h2>QR och lag</h2>${qrUrl ? `<img src="${qrUrl}" alt="QR-kod till quizet">` : ''}<p>${esc(location.host)}</p></div>`
    if (mode === 'status') { const r = S.rounds.find(r => r.status === 'open'), qs = r ? S.questions.filter(q => q.round_id === r.id && !isIdle(q)) : []
      return `<div class="kpv"><p class="k">Rundstatus${r ? `: ${esc(r.name)}` : ''}</p><ul>${S.teams.map(t => row(t, '', r ? `${qs.filter(q => progress(t, q).ok).length} av ${qs.length} klara` : '')).join('')}</ul></div>` }
    if (mode === 'scores') return `<div class="kpv"><p class="k">Ställning</p><ul>${ranked().map(t => row(t, '', `${fx(total(t))} p`)).join('')}</ul></div>`
    if (mode === 'podium') { const [a, b, c] = ranked(), col = (t, k) => t ? `<div class="p${k}">${flagSVG(t.flag, t.name, 'fchip')}<b>${esc(t.name)}</b><span>${fx(total(t))} p</span></div>` : ''
      return `<div class="kpv"><h2>Prispallen</h2><div class="kpod">${col(b, 2)}${col(a, 1)}${col(c, 3)}</div></div>` }
    if (mode === 'reveal') {
      const q = S.questions.find(q => q.id === quiz.display.question); if (!q) return text('Facit')
      const facit = S.facit[q.round_id]?.[q.id], k = walkStep(q)
      if (k) { const v = trapOf(q)
        return `<div class="kpv"><p class="k">Steg ${k} av ${trapWalk(q)}, ${trapPts(v.n, k)} p</p><h2>${esc(clueTxt(q, k))}</h2><ul>${S.teams.map(t => { const l = v.locks.find(x => x.team_id === t.id && x.step <= k); return row(t, '', l ? `låste på ${trapPts(v.n, l.step)} p` : '') }).join('')}</ul></div>` }
      return `<div class="kpv"><p class="k">${q.nr}. ${esc(stripNo(q.label))}</p><h2>${esc(facitText(q, facit, ' · '))}</h2><ul>${S.teams.map(t => { const g = grade(t, q), p = g?.graded ? Number(g.points) : null, full = fullPoints({ ...q, facit }, g?.final)
        return row(t, p == null ? '' : p >= full ? 'r' : p > 0 ? 'h' : 'w', p == null ? '' : `${fx(withStake(t, q, p))} p`) }).join('')}</ul></div>`
    }
    if (mode === 'camera') return cam.live ? '<div class="kcamv" id="kcamv"></div>' : text('Kameran', cam.connected ? 'Livebilden syns på storbilden' : 'Väntar på telefonen')
    return text('Värdarna rättar', 'Snart avslöjas svaren')
  }
  const ranked = () => [...S.teams].sort((a, b) => total(b) - total(a))
  const facitText = (q, facit, sep) => facit == null ? '' : q.kind === 'mc' ? listTxt(facit) : isPin(q) ? 'Punkten på bilden' : isSld(q) ? sldFmt(q.layout, facit[0]) : q.layout ? linesTxt(q.layout, facit, sep) : facit.map(mainOf).join(sep)

  // ---------- Den gula knappen ----------
  const typeName = q => q.bet ? 'Satsa' : q.live ? 'Livefråga' : isBuzz(q) ? 'Snabbhetsfråga' : isTrap(q) ? 'Trappan' : isBrain(q) ? 'Kasta in' : isSeg(q) ? 'Segment' : isOrd(q) ? 'Ordning' : isPair(q) ? 'Para ihop' : isSld(q) ? 'Reglage' : isPin(q) ? 'Fäst svar' : q.kind === 'mc' ? 'Flerval' : 'Skriv svaret'
  const nameOfSlide = s => wheelOf(s) ? 'Snurrhjulet' : pollOf(s) ? pollQ(pollOf(s)).slice(0, 40) : s?.items?.find(x => x.type === 'text' && x.text?.trim())?.text.trim().split('\n')[0].slice(0, 40) || ''
  // En video som kommer fram i ett senare delmoment går inte att spela än
  const toPlay = () => { const m = mixer().unplayed(), s = S.deck.slides[slideIdx()]; return m?.kind === 'video' && s?.items?.[m.i] && !seen(s, s.items[m.i], stepNow()) ? null : m }
  const qsNow = () => S.questions.map(q => ({ id: q.id, nr: q.nr, label: stripNo(q.label), r: qRound(q), left: leftOf(q), shown: !!q.revealed_at, done: done(q), draft: q.live ? draftOf(q).label || '' : '' }))
  // Avslöjandet som pågår steg för steg: linjerna i Para ihop eller ledtrådarna i Trappan
  function revealSteps() {
    const { mode, step, question } = quiz.display || {}, q = mode === 'reveal' && step && S.questions.find(q => q.id === question)
    return !q ? null : isTrap(q) ? { k: step, of: trapWalk(q), trap: true } : { k: step, of: q.fields.length }
  }
  function situation() {
    const q = questionOf(S.deck.slides[liveOrPrep()]), a = activeQ(), B = q && isBuzz(q) ? buzzInfo(S.buzz, q.id) : null
    const qs = qsNow()
    const d = q?.live && draftOf(q)
    const sel = view === 'ratt' ? gradeNow().q : null
    return {
      view, mode: quiz.display?.mode || 'lobby', i: liveOrPrep(), pick: pickIdx(), rounds: S.rounds, qs,
      slides: S.deck.slides.map(s => { const x = questionOf(s), secs = Number(s.timer) || 0
        return { kind: s.kind || 'slide', wheel: !!wheelOf(s), poll: pollOf(s)?.k, q: x && qs.find(q => q.id === x.id), r: roundNear(s), name: s.kind === 'round' ? roundNear(s)?.name || '' : nameOfSlide(s), type: x ? `${typeName(x)}${secs ? `, timern ${fmtSecs(secs)} startar själv` : ''}` : '' } }),
      sel: sel?.id, doubts: sel ? doubts(sel) : 0, nofacit: !!sel && noFacit(sel) && leftOf(sel) > 0,
      live: d ? { sent: !!q.live.sent, none: liveAsk(d) === 'none', missing: liveMissing(d) } : null, media: toPlay(),
      buzz: B && { open: B.open, turn: B.turn, right: B.right, all: S.teams.length > 0 && B.queue.length >= S.teams.length && !B.turn },
      bet: q && isBetting(q) ? { n: S.teams.filter(t => progress(t, q).ok).length, of: S.teams.length } : null,
      trap: q && isTrap(q) && S.trap ? { step: trapOf(q).step, n: trapOf(q).n, all: trapLocked(q), next: clueTxt(q, trapOf(q).step + 1) } : null,
      ready: a && !isBuzz(a) && !isIdle(a) ? { n: S.teams.filter(t => progress(t, a).ok).length, of: S.teams.length } : null,
      lines: revealSteps(),
      wheel: wheelState(), poll: pollState(), over: q && timerState(timerOf(q.id)) === 'done', line: lineAt(S.deck), back: MODE_TXT[quiz.display?.back?.mode] || 'QR-koden'
    }
  }
  const names = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} och ${a.at(-1)}`
  // Raden till vänster om knappen: vad som händer just nu
  function say(wheel) {
    const mode = quiz.display?.mode || 'lobby', n = S.deck.slides.length, i = liveOrPrep(), s = S.deck.slides[i]
    if (view === 'ratt') {
      const k = S.questions.filter(q => qRound(q).status === 'closed' && leftOf(q)).length
      return [k ? `${k} ${k === 1 ? 'fråga' : 'frågor'} kvar att rätta` : 'Allt hittills är rättat', S.rounds.every(r => r.status === 'closed') ? 'Pilarna byter fråga' : 'Ni kan rätta nu eller spara allt till slutet']
    }
    if (listOpen()) return pickIdx() >= 0 ? [`Slajd ${pickIdx() + 1} är vald`, 'Lagen ser den inte än'] : ['Välj en slajd', mode === 'slide' ? `Slajd ${i + 1} av ${n} visas nu` : `Slajd ${i + 1} av ${n} är förberedd`]
    if (mode !== 'slide') {
      if (mode === 'lobby' && S.rounds.every(r => r.status === 'draft')) {
        const f = S.teams.filter(t => t.flag_ready).length
        return [S.teams.length ? `${S.teams.length} lag ombord` : 'Väntar på lagen', S.teams.length ? `${S.members.length} spelare, ${f} av ${S.teams.length} flaggor är hissade` : 'Storbilden visar QR-koden']
      }
      return [`Storbilden visar ${MODE_TXT[mode] || ''}`, mode === 'camera' || !n ? '' : 'Pilarna förbereder nästa slajd utan att den syns']
    }
    const q = questionOf(s), r = roundOf(s), pos = `Slajd ${i + 1} av ${n}`
    if (wheel) return wheel.busy ? ['Hjulet snurrar', 'Temat visas när det stannar'] : wheel.spun ? [`Det blev ${wheel.t}`, S.rounds.some(r => r.status === 'open') ? pos : 'Syns nu i lagens mobiler'] : ['Dags att snurra', 'Låt gärna någon ur vinnarlaget trycka']
    const ps = pollNow(), st = ps && S.polls[ps.id]
    if (st) return st.open ? [`${pollName(pollOf(ps))} är öppen`, pos] : [pollOf(ps).k === 'box' ? 'Önskelådan är stängd' : result(pollOf(ps), st), pollLinked(ps) && !wheelFields(pollOf(ps), st) ? 'Hjulet behöver minst två svar, annars används dess egna fält' : pos]
    if (!q) return [r ? r.name : nameOfSlide(s) || pos, pos]
    const facit = S.facit[q.round_id]?.[q.id], other = S.rounds.find(x => x.status === 'open' && x.id !== r?.id)
    if (r?.status === 'draft') return other ? [`${other.name} är fortfarande öppen`, 'Bara en kan vara öppen åt gången'] : [`${r.name} är inte öppnad`, pos]
    if (r?.status === 'closed') return [`${r.solo ? 'Frågan' : 'Rundan'} är stängd`, other ? `Lagen svarar på ${other.solo ? other.name.toLowerCase() : other.name}` : 'Lagens svar är låsta']
    if (isIdle(q)) {
      const up = upOf(q).map(teamName), none = liveAsk(draftOf(q)) === 'none'
      return [up.length ? `${names(up)} är uppe` : `Dags för ${q.live.title}`, none ? 'Bara poäng, ingen fråga' : 'Lagen ser inte frågan än']
    }
    if (isBuzz(q)) {
      const B = buzzInfo(S.buzz, q.id), f = facit?.[0] ? `Facit: ${facitAll(facit[0])}` : pos
      return [B.right ? `${teamName(B.right.team_id)} svarade rätt` : B.turn ? `${teamName(B.turn.team_id)} har turen` : !B.open ? 'Spaken är låst' : B.queue.length ? 'Fel svar, spaken är fri för resten' : 'Vem är snabbast?', f]
    }
    if (isBetting(q)) return [`Lagen satsar på ${q.bet.cat}`, 'De ser inte frågan än']
    if (isTrap(q) && timerState(timerOf(q.id)) !== 'done') {
      const v = trapOf(q), k = S.teams.filter(t => progress(t, q).ok).length, f = facit?.[0] ? `Facit: ${facitAll(facit[0])}` : pos
      return [!v.step ? 'Läs frågan, sedan första ledtråden' : k && k === S.teams.length ? 'Alla lag har låst' : `${k} av ${S.teams.length} lag har låst`, f]
    }
    const w = S.teams.filter(t => !progress(t, q).ok), over = timerState(timerOf(q.id)) === 'done'
    return [over ? 'Tiden är ute' : !S.teams.length ? `Fråga ${q.nr} är öppen` : !w.length ? 'Alla lag är klara' : w.length < 3 ? `Vi väntar på ${names(w.map(t => t.name))}` : `${S.teams.length - w.length} av ${S.teams.length} lag är klara`, over ? 'Svaren på frågan är låsta' : pos]
  }
  let mainKey = '', lockUntil = 0
  function dock() {
    const c = situation(), m = nextStep(c), [a, b] = say(c.wheel), ratt = view === 'ratt', q = questionOf(S.deck.slides[c.i]), key = m.judge ? `judge${c.buzz.turn.team_id}` : m.label
    if (key !== mainKey) { mainKey = key; lockUntil = Date.now() + 450 }
    const ds = d => Object.entries(d || {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')
    const G = ratt ? gradeNow() : null, n = S.deck.slides.length, live = quiz.display?.mode === 'slide'
    const arrow = (d, label) => { const to = ratt ? G.list[G.i + d] : S.deck.slides[c.i + d]
      return `<button class="karr ${d < 0 ? 'kl' : 'kr'}" data-act="${ratt ? 'gsel' : live ? 'slide' : 'prep'}" ${ratt ? `data-q="${to?.id || ''}" data-v="${d}"` : `data-n="${c.i + d}"`} aria-label="${label} ${ratt ? 'frågan' : 'slajden'}" ${to && (ratt || (quiz.display?.mode !== 'camera' && !(live && d > 0 && (stopHere(c.i) || c.wheel?.busy)))) ? '' : 'disabled'}>${ico(d < 0 ? 'l' : 'r')}</button>` }
    // Timern för frågan som syns, annars den som går
    const run = S.timers.filter(t => ['run', 'pause'].includes(timerState(t))), t = run.find(t => t.q === q?.id) || run[0]
    const tq = t && S.questions.find(x => x.id === t.q), on = t && timerState(t) === 'run', open = q && qRound(q).status === 'open'
    const secs = Number(S.deck.slides[c.i]?.timer) || 60
    const mid = `${undo ? `<button class="kundo" data-act="undo" title="${esc(undo.label)}" aria-label="Ångra: ${esc(undo.label)}">${ico('undo')} Ångra<i style="animation-delay:${undo.at - Date.now()}ms"></i></button>` : ''}
      ${ratt ? '' : t ? `<span class="ktime"><b class="tleft" data-q="${t.q}">${fmtSecs(secsLeft(t, S.toff))}</b>${tq && tq !== q ? `<small>Fråga ${tq.nr}</small>` : on ? '' : '<small>pausad</small>'}</span>
          <button class="kic" data-act="tmr" data-v="${on ? 'pause' : 'resume'}" data-q="${t.q}" aria-label="${on ? 'Pausa timern' : 'Fortsätt timern'}">${ico(on ? 'pause' : 'play')}</button>
          <button class="ksec" data-act="tmr" data-v="add" data-q="${t.q}">+15 s</button>
          <button class="${armed['tc' + t.q] ? 'veto' : 'kic'}" data-act="tmr" data-v="cancel" data-q="${t.q}" aria-label="Avbryt timern">${armed['tc' + t.q] ? 'Avbryt?' : ico('x')}</button>`
        : live && open && !c.over && !isIdle(q) && !isBetting(q) ? `<button class="ksec" data-act="tstart" data-q="${q.id}" data-s="${secs}">Starta timer</button>` : ''}
      ${live && !ratt && !undo && !listOpen() && q && qRound(q).status === 'closed' && !isIdle(q) && !q.revealed_at ? `<button class="${armed['re' + q.round_id] ? 'veto' : 'ksec'}" data-act="reopen" data-r="${q.round_id}">${armed['re' + q.round_id] ? 'Säker? Tryck igen' : `Öppna ${thing(qRound(q))} igen`}</button>` : ''}
      ${moreOf(q) ? `<button class="ksec" data-act="lmore" data-q="${q.id}">${ico('mic')} En till</button>` : ''}
      ${!ratt && m.wait ? `<button class="ksec" data-act="close" data-r="${q.round_id}">Stäng ${thing(qRound(q))}</button>` : ''}`
    // Delmomenten: två små knappar ovanför den gula, bara på slajder som har klickstopp
    const shownNow = live && !ratt && !listOpen() ? shownSlide(S.deck.slides[c.i]) : null, steps = stepsOf(shownNow), k = steps ? stepNow() : 0, more = steps - k
    const del = !steps ? '' : `<div class="kdel" role="group" aria-label="Delmoment"><button data-act="del" data-v="-1" aria-label="Förra delmomentet" ${k ? '' : 'disabled'}>${ico('l')}</button><div aria-live="polite"><b>${k} av ${steps}</b><small>${more ? `Nästa: ${esc(stepName(shownNow, animOf(shownNow), k + 1))}` : 'Allt är framme'}</small></div><button class="kdn" data-act="del" data-v="1" aria-label="Nästa delmoment" ${more ? '' : 'disabled'}>${ico('r')}</button></div>`
    document.getElementById('kdock')?.classList.toggle('del', !!del)
    if (more > 0 && m.act === 'slide') m.sub = `Hoppar över ${more} delmoment`
    if (more > 0 && m.act === 'close') m.sub = `${more} delmoment kvar${m.sub ? `. ${m.sub}` : ''}`
    const main = m.judge ? `<button class="yes" data-act="bzjudge" data-q="${q.id}" data-t="${c.buzz.turn.team_id}" data-v="right">Rätt</button><button class="no" data-act="bzjudge" data-q="${q.id}" data-t="${c.buzz.turn.team_id}" data-v="wrong">Fel</button>`
      : `<button id="kgo" ${m.act ? `data-act="${m.act}"${ds(m.d)}` : 'disabled'}>${esc(m.label)}${m.sub ? `<small>${esc(m.sub)}</small>` : ''}</button>`
    const up = ratt || !n ? '' : `<button class="kic kup" data-act="slides" aria-expanded="${listOpen()}" aria-controls="klist" aria-label="${listOpen() ? 'Stäng slajdlistan' : 'Visa alla slajder'}" title="${listOpen() ? 'Stäng slajdlistan' : 'Visa alla slajder'}" ${quiz.display?.mode === 'camera' ? 'disabled' : ''}>${ico(listOpen() ? 'down' : 'up')}</button>`
    const horn = !sounds.ready ? '' : `<button class="kic" data-act="sounds" aria-expanded="${sounds.open}" aria-controls="kljud" aria-label="${sounds.open ? 'Stäng ljudknapparna' : 'Visa ljudknapparna'}" title="Ljudknappar">${ico('horn')}</button>`
    return `${arrow(-1, 'Förra')}<div class="ksay">${up}${horn}<div aria-live="polite"><b>${esc(a)}</b><span>${esc(b)}</span></div></div><div class="kmid">${mid.trim()}</div>${del}<div class="kmain">${main}</div>${arrow(1, 'Nästa')}`
  }

  // Alla slajder som miniatyrer. Markeringarna sätts efteråt, så att bilderna inte ritas om vid varje tryck.
  let listAt = null
  function drawList() {
    const el = document.getElementById('klist'), on = listOpen()
    el.hidden = !on
    if (!on) { put('klist', ''); listAt = null; return }
    const line = lineAt(S.deck)
    put('klist', S.deck.slides.map((s, i) => {
      const q = questionOf(s), r = roundOf(s), st = { open: 'Öppen', closed: 'Stängd' }[r?.status] || ''
      const name = q ? `Fråga ${q.nr}` : s.kind === 'round' ? r?.name || 'Rundstart' : nameOfSlide(s)
      return `<div class="kth${i === line ? ' kline-after' : ''}"><div class="kscreen">${slideHTML(shownSlide(s))}</div><button data-act="pick" data-n="${i}" aria-label="Välj slajd ${i + 1}${name ? `, ${esc(name)}` : ''}${st ? `, ${st.toLowerCase()}` : ''}"><b>${i + 1}</b><span>${esc(name)}</span>${i === line ? '<small class="kgl">Sedan rättning</small>' : st ? `<small>${st}</small>` : ''}</button></div>`
    }).join(''))
    const now = liveOrPrep(), p = pickIdx(), live = quiz.display?.mode === 'slide'
    ;[...el.children].forEach((x, i) => {
      x.classList.toggle('now', live && i === now); x.classList.toggle('pick', i === p || (!live && p < 0 && i === now))
      x.querySelector('button').setAttribute('aria-pressed', i === p)
    })
    if (now !== listAt && el.children[now]) { listAt = now; if (p < 0) el.scrollTop = el.children[now].offsetTop - (el.clientHeight - el.children[now].offsetHeight) / 2 }
  }

  // Ångra: finns i åtta sekunder efter att en runda stängts eller ett svar på spaken bedömts
  let undo = null
  function setUndo(label, run) {
    const mine = undo = { label, run, at: Date.now() }
    setTimeout(() => { if (undo === mine) { undo = null; render() } }, 8000)
  }
  async function runUndo() {
    const u = undo; if (!u) return
    undo = null; render()
    try { await u.run(); toast('Ångrat') } catch {}
    await load(); render()
  }

  // ---------- Menyn och lagrutan ----------
  let sheet = null, teamQr = null   // teamQr: lagets QR-kod i lagrutan, { id, url }
  const dlg = document.createElement('dialog'); dlg.id = 'kdlg'; document.body.append(dlg)
  // Fönstret med alla lag och de som väntar på att bli insläppta
  const crew = createTeams({
    dlg, S, quiz, alive, head: t => head(t), isOpen: () => S.rounds.some(r => r.status === 'open'),
    render: () => render(), reload: async () => { await load(); render() }, bonus: id => { sheet = { type: 'bonus', id, pts: 1 }; render() }, undo: setUndo })
  const waiting = () => (S.asks || []).filter(r => r.status === 'waiting').length
  const pickEl = document.createElement('div')   // här väljer man skärm för storbilden
  dlg.addEventListener('close', () => { sheet = null; teamQr = null; crew.reset(); if (dev.open) dev.toggle(); pickEl.innerHTML = ''; render() })
  dlg.addEventListener('pointerdown', e => { if (e.target === dlg) dlg.close() })
  const head = t => `<div class="kdh"><h2>${t}</h2><button class="kic" data-act="shut" aria-label="Stäng rutan">${ico('x')}</button></div>`
  const line = (t, sub, btn) => `<div class="kline"><span>${t}${sub ? `<small>${sub}</small>` : ''}</span>${btn}</div>`
  function menuHTML() {
    const sw = (on, act) => `<button class="ksw" data-act="${act}" aria-pressed="${!!on}">${on ? 'På' : 'Av'}</button>`, code = encodeURIComponent(quiz.join_code)
    const max = quiz.team_max, big = S.teams.filter(t => S.members.filter(m => m.team_id === t.id).length > max), over = big.length > 1 ? `${big.length} lag` : big[0] && esc(big[0].name)
    return `${head('Meny')}
      <section><h3>Under kvällen</h3>
        ${line('Lagen', waiting() ? `${waiting()} väntar på att komma in` : 'Släpp in, flytta, lägg till medlemmar och ta bort lag', `<button class="${waiting() ? 'pri' : 'sec'}" data-act="crew">Öppna</button>`)}
        ${line('Reaktioner på storbilden', 'Hjärtan och applåder från mobilerna', sw(quiz.reactions_on, 'reactions'))}
        ${line('Max per lag', over ? `${over} har fler redan. De får vara kvar, men ingen ny kommer in` : 'Så många kan gå med i varje lag', `<span class="kstp"><button class="sec" data-act="tmax" data-v="-1" aria-label="En färre per lag" ${max <= 1 ? 'disabled' : ''}>−</button><b aria-live="polite">${max}</b><button class="sec" data-act="tmax" data-v="1" aria-label="En fler per lag" ${max >= 10 ? 'disabled' : ''}>+</button></span>`)}
        ${colors.ready ? line('Storbildens färger', 'QR och lag, rundstatus, ställning och prispall', '<button class="sec" data-act="scol">Ändra</button>') : ''}
        ${device ? '' : line('Öppna storbilden', 'I ett eget fönster på projektorn', '<button class="sec" data-act="bigscreen">Öppna</button>')}
        <div id="kpick"></div>
        ${device || coarse() ? '' : !canCast ? line('Casta till tv', 'Öppna Kör quiz i Chrome på datorn för att casta', '')
          : line('Casta till tv', caster.on ? (bigScreenOpen() ? 'Tv:n visar storbilden. Stäng storbilden på datorn, annars hörs ljudet dubbelt' : 'Tv:n visar storbilden, och ljudet hörs där') : castErr || 'För hemmaquiz. Tv:n och datorn ska vara på samma wifi', `<button class="sec" data-act="cast" aria-pressed="${caster.on}" ${caster.busy ? 'disabled' : ''}>${caster.on ? 'Sluta casta' : caster.busy ? 'Ansluter…' : 'Casta'}</button>`)}
        ${line('Platta och mobil', 'Enheter som får styra quizet', device ? '' : `<button class="sec" data-act="pair" aria-pressed="${dev.open}">${dev.open ? 'Dölj kod' : 'Visa kod'}</button>`)}
        <div id="kdev"></div>
        <details id="d-qr"><summary>QR-kod till quizet</summary><div class="kqr">${qrUrl ? `<img src="${qrUrl}" alt="QR-kod till quizet">` : ''}<p>${esc(location.origin)}/?quiz=${esc(quiz.join_code)}</p></div></details></section>
      ${S.rounds.length ? `<section><h3>Rundor och frågor</h3>${S.rounds.map(r => { const a = armed['re' + r.id], o = S.rounds.some(x => x.status === 'open')
        return line(esc(r.name), { draft: 'Inte öppnad', open: 'Öppen för lagen', closed: 'Stängd' }[r.status], r.status === 'open' ? `<button class="sec" data-act="close" data-r="${r.id}">Stäng</button>`
          : o && r.status === 'draft' ? '' : r.status === 'draft' ? `<button class="sec" data-act="open" data-r="${r.id}">Öppna</button>` : `<button class="${a ? 'veto' : 'sec'}" data-act="reopen" data-r="${r.id}">${a ? 'Säker? Tryck igen' : 'Öppna igen'}</button>`) }).join('')}</section>` : ''}
      <section><h3>Förberedelser</h3>
        ${device ? '' : `<div class="kline"><label for="pick">Quiz</label><select id="pick">${quizzes.map(z => `<option value="${esc(z.join_code)}" ${z.id === quiz.id ? 'selected' : ''}>${esc(z.title)}${z.quiz_date ? ' · ' + esc(z.quiz_date) : ''}</option>`).join('')}</select></div>
        ${line('Presentation och frågor', '', `<a class="sec" href="/?vard&quiz=${code}&presentation">Redigera</a>`)}
        ${line('Mina quiz', '', '<a class="sec" href="/?vard">Visa alla</a>')}`}
        ${!device && !coarse() && sounds.ready ? line('Ljudknappar', 'Döp dem, välj ljud och byt ordning', '<button class="sec" data-act="sedit">Ändra</button>') : ''}
        ${line('Testläge', 'Lagens mobiler kan börja om', sw(quiz.test_mode, 'testmode'))}</section>
      <section id="d-reset"><h3>Nollställ efter en testkörning</h3><p class="mut">Alla svar, poäng och bonusar försvinner. Frågorna finns kvar, men livefrågorna töms.</p>
        <button class="${armed.reset ? 'veto' : 'kdng'}" data-act="reset" data-v="0">${armed.reset ? 'Säker? Tryck igen' : 'Nollställ svar och poäng'}</button>
        <button class="${armed.resetall ? 'veto' : 'kdng'}" data-act="resetall" data-v="1">${armed.resetall ? 'Säker? Tryck igen' : 'Nollställ och ta bort alla lag'}</button></section>
      ${coarse() ? '' : '<section><h3>Tangenter</h3><p>Mellanslag trycker på den gula knappen. Pilarna och klickern bläddrar, och tar delmomenten på slajden först. Pil upp visar alla slajder. Z ångrar.</p></section>'}
      ${device ? '' : `<p class="mut">Inloggad som ${esc(user.email)} <button class="link" id="out">Logga ut</button></p>`}`
  }
  // Lagets ruta: vilka som är med, flytta någon till ett annat lag, och flaggan
  function teamHTML(t) {
    const go = S.rounds.some(r => r.status !== 'draft'), ms = S.members.filter(m => m.team_id === t.id), open = t.flag_open && go
    return `${head(`${flagSVG(t.flag, t.name, 'fchip')}${esc(t.name)}`)}
      ${asksHTML(t)}<section>${S.teams.length > 1 && S.rounds.some(r => r.status === 'open') ? '<p class="mut">En runda är öppen. Flyttar du någon nu försvinner personens röster i det gamla laget.</p>' : ''}
        ${ms.map(m => `<div class="kline"><span>${esc(m.name)}<small>${alive(m) ? 'Mobilen är igång' : m.ashore ? 'Har gått i land' : seatFree(m) ? 'Ingen mobil än' : 'Mobilen är inte igång just nu'}</small></span>
          ${S.teams.length > 1 ? `<select data-mv="${m.id}" aria-label="Flytta ${esc(m.name)} till"><option value="">Flytta till…</option>${S.teams.filter(x => x.id !== t.id).map(x => {
            const n = S.members.filter(y => y.team_id === x.id).length
            return `<option value="${x.id}" ${n >= quiz.team_max ? 'disabled' : ''} ${moveTo[m.id] === x.id ? 'selected' : ''}>${esc(x.name)}${n >= quiz.team_max ? ' (fullt)' : ` (${n} pers)`}</option>` }).join('')}</select>
          ${moveTo[m.id] ? `<button class="${armed['mv' + m.id] ? 'veto' : 'sec'}" data-act="move" data-m="${m.id}">${armed['mv' + m.id] ? 'Säker? Tryck igen' : 'Flytta'}</button>` : ''}` : ''}</div>`).join('') || '<p class="mut">Ingen är med i laget just nu.</p>'}
        <p class="mut small">Ljud vid spaken: ${SOUND_NAMES[S.teams.indexOf(t) % SOUND_NAMES.length].toLowerCase()}</p>
        ${teamQr?.id === t.id ? `<div class="kqr"><img src="${teamQr.url}" alt="QR-kod till ${esc(t.name)}"><p>Den som skannar kommer rakt in i ${esc(t.name)}</p></div>` : `<button class="sec" data-act="teamqr" data-t="${t.id}">Visa lagets QR-kod</button>`}</section>
      ${go || t.flag_ready || t.flag ? `<section><h3>Flaggan</h3><div class="kmore">
        ${go || t.flag_ready ? `<button class="sec" data-act="hflag" data-t="${t.id}" data-v="${open ? 'lock' : 'unlock'}">${open ? 'Lås flaggan igen' : 'Låt laget ändra flaggan'}</button>` : ''}
        ${t.flag ? `<button class="${armed['f' + t.id] ? 'veto' : 'sec'}" data-act="hflag" data-t="${t.id}" data-v="reset">${armed['f' + t.id] ? 'Säker? Tryck igen' : 'Ta bort flaggan'}</button>` : ''}</div></section>` : ''}`
  }

  // ---------- Rita ----------
  // Sidan byggs en gång och sedan byts bara de delar som har ändrats. Då hackar inte bilderna och
  // inget flyttar sig under fingret när ett lag svarar.
  const ICONS = { wheel: '<circle cx="12" cy="12" r="7"/><path d="M12 2v20M2 12h20M5 5l14 14M19 5L5 19"/>', mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v4"/>', up: '<path d="M5 15l7-7 7 7"/>', horn: '<path d="M4 10v4h3l9 5V5l-9 5zM19.5 9a4 4 0 010 6"/>', pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>', down: '<path d="M5 9l7 7 7-7"/>', l: '<path d="M15 5l-7 7 7 7"/>', r: '<path d="M9 5l7 7-7 7"/>', play: '<path d="M7 4l13 8-13 8z"/>', pause: '<path d="M8 5v14M16 5v14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', undo: '<path d="M9 6L4 11l5 5M4 11h10a5 5 0 010 10h-3"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>', moon: '<path d="M20 14A8 8 0 1110 4a7 7 0 0010 10z"/>' }
  function ico(n) { return `<svg class="ki" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>` }
  // Mörkt från början, eftersom lokalen är mörk. Valet sparas på enheten.
  const dark = () => (localStorage.getItem('kor-tema') || 'dark') === 'dark'
  const setTheme = t => { localStorage.setItem('kor-tema', t); document.documentElement.dataset.theme = t }
  document.documentElement.dataset.theme = dark() ? 'dark' : 'light'
  let qrUrl = ''
  QRCode.toDataURL(`${location.origin}/?quiz=${quiz.join_code}`, { margin: 1, width: 280 }).then(u => { qrUrl = u; if (S.ready) render() }, () => {})

  const drawn = {}
  function put(id, html) {
    if (drawn[id] === html) return false
    const el = document.getElementById(id); if (!el) return false
    // Behåll det som är utfällt, ifyllt och rullat när delen ritas om
    const open = [...el.querySelectorAll('details[id]')].filter(d => d.open).map(d => d.id)
    const ae = document.activeElement, own = ae?.dataset?.own && el.contains(ae) ? { id: ae.id, v: ae.value, at: ae.type === 'text' ? ae.selectionStart : null } : null
    const rolls = [...el.querySelectorAll('[data-keep]')].map(x => [x.dataset.keep, x.scrollLeft])
    el.innerHTML = html; drawn[id] = html
    open.forEach(id => { const d = document.getElementById(id); if (d) d.open = true })
    rolls.forEach(([k, x]) => { const y = el.querySelector(`[data-keep="${k}"]`); if (y) y.scrollLeft = x })
    if (own) { const x = document.getElementById(own.id); if (x && !x.disabled) { x.value = own.v; x.focus(); if (own.at != null) x.setSelectionRange(own.at, own.at) } }
    return true
  }
  const slot = (id, node) => { const el = document.getElementById(id); if (el && el.firstChild !== node) el.replaceChildren(node) }

  // Ny fråga i rättningen: börja högst upp, och rulla fram frågans knapp i raden
  let picked = null
  function showPicked() {
    const card = document.querySelector('#kgrade [data-gq]'); if (!card || view !== 'ratt') { picked = null; return }
    if (card.dataset.gq === picked) return
    const row = document.querySelector('.gstrip'), on = row.querySelector('.on'), first = picked === null
    picked = card.dataset.gq
    if (on) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2
    document.getElementById('kgrade').scrollTop = 0
    if (!first && document.body.classList.contains('kstack')) scrollTo(0, 0)
  }

  const wide = () => layoutNow() !== 'mob' && innerWidth >= 1000
  function render() {
    if (mixer().busy || pressing) { renderLater = true; return }   // vänta tills volymreglaget eller knappen släpps
    if (!document.getElementById('kdock')) {
      app.innerHTML = `<div id="kwarn"></div><div id="ktop"></div>
        <div id="kscen" class="kstage"><div class="klive"><div class="kfit" data-swipe><div id="klv" class="kscreen lv" role="img" aria-label="Det som syns på storbilden nu"></div></div>
          <div class="ktools"><div id="kmodes" class="kseg" role="group" aria-label="Vad storbilden visar"></div><div id="kvol"></div></div></div>
          <aside class="kside"><section id="kdown"></section><section id="kpoll"></section><section id="klive"></section><section id="kcam"></section><section id="kbuzz"></section><section id="kaud"></section><section id="knext"></section><section id="knotes"></section></aside></div>
        <div id="kratt" class="kstage"><div id="kgrade"></div><aside class="kside"><section><h3>På storbilden nu</h3><div class="kpad"><div id="klv2" class="kscreen lv" role="img" aria-label="Det som syns på storbilden nu"></div></div></section><section id="ktab"></section></aside></div>
        <div id="kteams" role="group" aria-label="Lagen"></div><div id="kfoot"><div id="klist" role="group" aria-label="Alla slajder" hidden></div><div id="kljudw"></div><div id="kdock"></div></div>`
      for (const k in drawn) delete drawn[k]
      // Göm rutor i sidospalten som är tomma just nu. Det görs här och inte med :has(:empty) i css,
      // för Safari på äldre iPad märker inte när en gömd ruta får innehåll (då försvann playknappen).
      const tidy = () => {
        for (const x of app.querySelectorAll('.livepanel')) x.classList.toggle('tom', !x.querySelector('.lvup')?.childNodes.length)
        for (const x of app.querySelectorAll('.kside>section')) {
          const gone = ![...x.children].some(y => !y.hidden && y.childNodes.length)
          if (x.hidden !== gone) x.hidden = gone   // bara vid en ändring, annars väcker den sig själv om och om igen
        }
      }
      new MutationObserver(tidy).observe(app.querySelector('.kside'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })
      tidy()
    }
    const L = layoutNow(), big = wide(), ratt = view === 'ratt', mode = quiz.display?.mode || 'lobby', live = mode === 'slide', n = S.deck.slides.length
    for (const x of ['desk', 'pad', 'mob']) document.body.classList.toggle(`l-${x}`, x === L)
    document.body.classList.toggle('kwide', big); document.body.classList.toggle('kstack', !big)
    document.body.classList.toggle('kratt', ratt); document.body.classList.toggle('testmode', !!quiz.test_mode)
    const focus = document.activeElement?.closest?.('#kdock, #ktop') && keyboard ? [...document.activeElement.parentElement.querySelectorAll('button')].indexOf(document.activeElement) : -1
    const where = focus >= 0 && document.activeElement.parentElement.className

    put('kwarn', `${S.offline ? '<p class="kconn">Ingen kontakt just nu. Försöker igen…</p>' : ''}${quiz.test_mode ? '<p class="ktest"><b>Testläge</b> Lagens mobiler kan börja om. Stängs av när du nollställer.</p>' : ''}`)
    const todo = S.questions.filter(q => qRound(q).status === 'closed' && leftOf(q)).length, cq = questionOf(S.deck.slides[liveOrPrep()]) || S.questions.filter(q => qRound(q).status !== 'draft').pop()
    const ended = S.rounds.length > 0 && S.rounds.every(r => r.status === 'closed'), begun = live || S.rounds.some(r => r.status !== 'draft')
    const line = lineAt(S.deck), at = mode === 'podium' ? 3 : live && !ratt && line >= 0 && slideIdx() > line && allDone() ? 4 : ratt || (ended && !live && mode !== 'lobby') ? 2 : begun ? 1 : 0
    const others = ctl.peers().filter(p => p.tab !== ctl.tab).length, on = [caster.on ? 'Castar till tv' : bigScreenOpen() || ctl.peers().some(p => p.big) ? 'Storbilden är öppen' : '', others ? `${others} ${others === 1 ? 'enhet till styr' : 'enheter till styr'}` : ''].filter(Boolean).join(', ')
    put('ktop', `${device ? '' : '<a class="khome" href="/?vard" aria-label="Till Mina quiz"><img src="/favicon.svg" alt="" width="26" height="26"></a>'}<h1>${esc(quiz.title)}</h1>
      <div class="kseg kview" role="group" aria-label="Flik"><button data-act="view" data-v="scen" aria-pressed="${!ratt}">Scenen</button><button data-act="view" data-v="ratt" aria-pressed="${ratt}">Rättning${todo ? `<span class="kn" aria-label="${todo} frågor kvar">${todo}</span>` : ''}</button></div>
      <div class="krail">${['Insläpp', cq && at === 1 ? `Fråga ${cq.nr} av ${S.questions.length}` : 'Quizet', 'Rättning', 'Prispall'].map((x, k) => `<span class="${k === at ? 'now' : k < at ? 'was' : ''}">${x}</span>`).join('<i></i>')}</div>
      ${on ? `<span class="kpeers">${on}</span>` : ''}
      <button class="kic" data-act="theme" aria-label="${dark() ? 'Byt till ljust läge' : 'Byt till mörkt läge'}">${ico(dark() ? 'sun' : 'moon')}</button><button class="ksec kmenu" data-act="menu">${ico('menu')} Meny${waiting() ? ` <span class="lnum" aria-label="${waiting()} väntar på att komma in">${waiting()}</span>` : ''}</button>`)

    syncLiveFacit()
    const pv = preview()
    put('klv', ratt ? '' : pv); put('klv2', ratt ? pv : '')
    slot('kcamv', cam.view)
    // Den lilla bilden rör sig som storbilden
    for (const id of ['klv', 'klv2']) { const st = live && S.deck.slides[slideIdx()] && document.querySelector(`#${id} .stage`); if (st) mini[id].show(st, shownSlide(S.deck.slides[slideIdx()]), stepNow()); else mini[id].reset(); if (st) { const x = S.deck.slides[slideIdx()]; miniWheel[id].show(st, shownSlide(x), quiz.display.media); fillPoll(st, x, S.polls[x.id]) } else miniWheel[id].reset() }
    put('kmodes', [['slide', 'Presentation'], ['lobby', 'QR och lag'], ['status', 'Rundstatus'], ['scores', 'Ställning']].map(([m, l]) =>
      `<button data-act="display" data-m="${m}" aria-pressed="${mode === m}">${l}</button>`).join('') + `<button data-act="${mode === 'camera' ? 'camback' : cam.connected ? 'camshow' : 'camera'}" aria-pressed="${mode === 'camera'}">Kamera</button>`
      + (ended ? `<button data-act="display" data-m="podium" aria-pressed="${mode === 'podium'}">Prispall</button>` : ''))
    const i = liveOrPrep(), s = S.deck.slides[i], next = live ? S.deck.slides[i + 1] : s, bq = activeQ()
    put('kbuzz', bq && isBuzz(bq) ? buzzPanel(bq) : bq && isTrap(bq) && S.trap ? trapPanel(bq) : '')
    const ps = pollNow(); put('kpoll', ps ? pollPanel(pollOf(ps), S.polls[ps.id], { wheel: pollLinked(ps), icon: ico('wheel') }) : '')
    put('knext', !n ? '<p class="mut">Quizet har ingen presentation än. Bygg den under Meny.</p>' : next ? `<h3>${live ? i === line ? 'Efter prispallen' : 'Härnäst' : `Förberedd: slajd ${i + 1} av ${n}, syns inte än`}</h3><div class="kscreen${live ? '' : ' pre'}" ${live ? '' : 'data-swipe'}>${slideHTML(shownSlide(next))}</div>` : '<h3>Det här är sista slajden</h3>')
    put('knotes', s?.notes?.trim() ? `<h3>Dina anteckningar</h3><p class="knote">${esc(s.notes)}</p>` : '')
    if (ratt) put('kgrade', gradeView())
    put('ktab', `${S.teams.length ? `<h3>Ställning just nu</h3><ol class="kscore">${ranked().map(t => `<li>${flagSVG(t.flag, t.name, 'fchip')}<span>${esc(t.name)}</span><b>${fx(total(t))} p</b>${bonusBtn(t)}</li>`).join('')}</ol>` : ''}${S.grades.some(g => g.graded) ? '' : `<p class="mut">${ended ? 'När du avslöjar visas facit och lagens svar här och i mobilerna.' : 'Du kan rätta det som är stängt utan att något syns för lagen.'}</p>`}`)
    drawLive()
    put('kteams', teamRow())

    // Medan lagen satsar finns varken ljud eller video, så en video börjar först när frågan visas
    const at0 = live ? S.deck.slides[slideIdx()] : null, shown = betOn(at0) ? null : at0
    local.setSlide(shown ? quiz.display.slide : null, shown); local.setMedia(quiz.display?.media)
    remote.setSlide(shown ? quiz.display.slide : null, shown, quiz.display?.media)
    slot('kdown', downloads.panel); slot('kaud', mixer().panel); slot('kvol', mixer().volPanel); slot('kcam', cam.panel); cam.update(); if (sheet?.type !== 'menu') cam.pick()
    put('kdock', dock()); drawList(); slot('kljudw', sounds.panel); sounds.draw()
    tickTimers()
    if (focus >= 0) document.querySelector(`#kdock .${where || 'x'}, #ktop .${where || 'x'}`)?.querySelectorAll('button')[focus]?.focus()

    // Från presentatören: "Nollställ i Kör quiz" öppnar menyn vid nollställningen
    const jump = location.hash === '#nollstall'
    if (jump) { history.replaceState(null, '', location.pathname + location.search); sheet = { type: 'menu' } }
    const t = ['team', 'bonus'].includes(sheet?.type) && S.teams.find(t => t.id === sheet.id)
    if (sheet && (['menu', 'crew'].includes(sheet.type) || t)) {
      if (!document.getElementById('kdb')) { dlg.innerHTML = '<div id="kdb"></div>'; delete drawn.kdb }
      dlg.classList.toggle('side', sheet.type === 'menu')
      dlg.classList.toggle('wide', sheet.type === 'crew')
      if (!crew.dragging) put('kdb', sheet.type === 'crew' ? crew.html() : sheet.type === 'menu' ? menuHTML() : sheet.type === 'bonus' ? bonusHTML(t) : teamHTML(t))
      slot('kdev', dev.panel); slot('kpick', pickEl)
      if (!dlg.open) { dlg.showModal(); dlg.scrollTop = 0 }
      if (jump) { const d = document.getElementById('d-reset'); d.scrollIntoView({ block: 'center' }); d.classList.add('flash') }
    } else if (dlg.open) dlg.close()
    showPicked()
    autoJudge(); autoClose()
  }
  dlg.addEventListener('change', e => {
    if (e.target.id === 'pick') location.href = `/?vard&quiz=${encodeURIComponent(e.target.value)}`
    if (e.target.dataset.mv) { moveTo[e.target.dataset.mv] = e.target.value; render() }
  })
  dlg.addEventListener('click', e => { if (e.target.id === 'out') logout() })
  // Tangentbordets fokus ska ligga kvar när en knapp ritas om, men inte musens
  let keyboard = false
  document.addEventListener('keydown', () => { keyboard = true }, true)
  document.addEventListener('pointerdown', () => { keyboard = false }, true)
  function tickTimers() {
    for (const el of document.querySelectorAll('.tleft[data-q]')) {
      const t = S.timers.find(x => x.q === el.dataset.q), left = secsLeft(t, S.toff), txt = fmtSecs(left)
      if (el.textContent !== txt) el.textContent = txt
      el.classList.toggle('low', timerState(t) === 'run' && left <= 10)
    }
  }

  // Kameran: QR-kod som en telefon skannar, livebilden innan den visas, och knappar för att växla storbilden.
  // Panelen byggs en gång och flyttas in vid varje omritning, så att QR-koden och bilden inte ritas om.
  function cameraPanel() {
    const panel = document.createElement('div'); panel.className = 'campanel'; panel.hidden = true
    const view = document.createElement('div'); view.className = 'camfit'
    const big = view.appendChild(document.createElement('video'))
    panel.innerHTML = `<div class="camfit"><video playsinline muted autoplay></video></div>
      <p class="camstatus" aria-live="polite"></p>
      <div class="camwarn"><p></p><button class="sec" data-act="bigscreen">Öppna storbilden</button><div class="campick"></div></div>
      <div class="row camact"></div>
      <details class="camqrs"><summary>Anslut en telefon</summary><div class="camjoin"><img class="camqr" alt="QR-kod för kameran">
        <p><b>Skanna med telefonen</b> (Android eller iPhone) och tryck på Starta. Inget ljud skickas.</p></div></details>`
    const $ = q => panel.querySelector(q), video = $('video')
    for (const v of [video, big]) { v.muted = true; v.autoplay = true; v.playsInline = true }
    let now = { live: false, phone: false, screen: null }, watch = null, acts = ''
    // Bilden i den stora förhandsvisningen är samma ström som i panelen
    const same = () => { if (big.srcObject !== video.srcObject) big.srcObject = video.srcObject; big.dataset.turn = video.dataset.turn || 0; if (big.isConnected && big.paused && big.srcObject) big.play().catch(() => {}); if (video.isConnected && video.paused && video.srcObject) video.play().catch(() => {}) }
    new MutationObserver(same).observe(video, { attributes: true, attributeFilter: ['data-turn'] })
    const start = () => {
      QRCode.toDataURL(cameraUrl(quiz.id, quiz.join_code), { margin: 1, width: 280 }).then(u => { $('.camqr').src = u })
      watch = cameraWatch(quiz.id, video, n => { if (n.phone !== now.phone) $('.camqrs').open = !n.phone; now = n; if (S.ready) render() })
    }
    const update = () => {
      const on = quiz.display?.mode === 'camera'
      if (on) panel.hidden = false
      if (!panel.hidden && !watch) { $('.camqrs').open = true; start() }
      $('.camfit').hidden = !now.live || on
      $('.camstatus').textContent = on && now.phone && now.screen ? 'Kameran visas på storbilden' : now.live && !on ? 'Livebilden från telefonen. Den syns inte på storbilden än.' : now.phone ? 'Telefonen är ansluten' : 'Ingen telefon ansluten än'
      $('.camstatus').classList.toggle('ok', now.phone)
      $('.camwarn').hidden = now.screen !== false
      $('.camwarn p').textContent = caster.on ? 'Kameran kan inte visas på tv:n när du castar. Den syns bara i ett storbildsfönster på datorn.'
        : device || coarse() ? 'Storbilden är inte öppen på datorn, så publiken kan inte se kameran. Öppna den från Kör quiz på datorn.'
        : 'Storbilden är inte öppen i den här webbläsaren, så publiken kan inte se kameran. Har du den öppen i en annan webbläsare eller på en annan dator? Öppna den härifrån i stället.'
      $('.camwarn button').hidden = caster.on || !!device || coarse()
      const html = on ? '' : `<button class="sec" data-act="camshow">Visa kameran på storbilden</button><button class="link" data-act="camera">Stäng rutan</button>`
      if (html !== acts) { acts = html; $('.camact').innerHTML = html }
      same()
    }
    return {
      panel, view, update,
      get connected() { return now.phone }, get live() { return now.live },
      // Valet av skärm visas här när menyn är stängd
      pick() { const el = $('.campick'); if (pickEl.parentNode !== el) el.append(pickEl) },
      restart() { if (!watch) return; watch.close(); now = { live: false, phone: false, screen: null }; start(); if (S.ready) render() },
      toggle() { panel.hidden = !panel.hidden; update() }
    }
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

  // Ett tryck utanför slajdlistan stänger den
  app.addEventListener('click', e => { if (listOpen() && !e.target.closest('#kfoot')) { setList(false); setTimeout(render) } }, true)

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
  let lay = layoutNow() + wide()
  addEventListener('resize', () => { const l = layoutNow() + wide(); if (l !== lay) { lay = l; if (S.ready) render() } })

  const onAct = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return
    if (b.closest('.kmain') && Date.now() < lockUntil) return   // knappen bytte precis text: ett dubbeltryck ska inte trycka på nästa steg
    const id = b.dataset.r, act = b.dataset.act
    // Ett dubbeltryck av misstag ska inte räknas som "Säker? Tryck igen"
    const key = [act, id, b.dataset.q, b.dataset.t, b.dataset.m, b.dataset.v].join(), quick = key === lastKey && Date.now() - lastAt < 500
    lastKey = key; lastAt = Date.now()
    if (quick && (['reopen', 'reset', 'resetall', 'bzreset', 'move', 'lback', 'bdrop', 'bgive', 'lbonus', 'lsend'].includes(act) || (act === 'tmr' && b.dataset.v === 'cancel') || (act === 'hflag' && b.dataset.v === 'reset'))) return
    if (!['tmr', 'tstart', 'prep', 'gsel', 'view', 'menu', 'team', 'shut', 'theme', 'pair', 'mplay', 'undo', 'bonus', 'bpts', 'lup', 'lright', 'lalt', 'laltdel', 'lwrite', 'slides', 'pick', 'tmax', 'crew', 'sounds', 'sedit', 'scol', 'lpick', 'lstop', 'lmenu', 'lqr', 'ladd', 'laddno', 'tpsnip', 'tpall'].includes(act)) undo = null
    if (act === 'view') { if (b.dataset.v !== view) gsel = null; setView(b.dataset.v); render(); if (!wide()) scrollTo(0, 0); return }
    if (crew.act(act, b)) return
    if (act === 'menu' || act === 'team' || act === 'crew') { sheet = { type: act, id: b.dataset.t }; render(); return }
    if (act === 'shut') { dlg.close(); return }
    if (act === 'bonus') { sheet = { type: 'bonus', id: b.dataset.t, pts: 1 }; render(); return }
    if (act === 'bpts') { sheet.pts = Math.max(0.5, Math.min(10, Number(b.dataset.v))); render(); return }
    if (act === 'bgive') {
      const t = S.teams.find(t => t.id === b.dataset.t); if (!t) return
      b.disabled = true
      if (await giveBonus([t], sheet.pts)) dlg.close()
      else { delete drawn.kdb; render() }
      return
    }
    if (act === 'bdrop') {
      const k = 'bd' + b.dataset.v + b.dataset.t
      if (!armed[k]) { armed[k] = true; render(); setTimeout(() => { armed[k] = false; render() }, 4000); return }
      armed[k] = false; b.disabled = true
      try { await call('drop_bonus', { p_quiz: quiz.id, p_batch: b.dataset.v, p_team: b.dataset.t }); toast('Bonusen är borttagen') } catch {}
      await load(); render(); return
    }
    if (['lup', 'lbonus', 'lsend', 'lback', 'lright', 'lalt', 'laltdel'].includes(act)) { await liveAct(act, b); return }
    if (act === 'lmore' || act === 'lless') { b.disabled = true; await (act === 'lmore' ? addLive(b.dataset.q) : dropLive(b.dataset.q)); return }
    if (act === 'theme') { setTheme(dark() ? 'light' : 'dark'); render(); return }
    if (act === 'trap') { b.disabled = true; const q = await trapReady(); if (q?.id === b.dataset.q) await nextClue(q); b.disabled = false; return }
    if (act === 'spin') { b.disabled = true; await spinWheel().catch(() => {}); return }
    if (act === 'pclose') { b.disabled = true; await closePoll(); return }
    if (act === 'popen') { const s = pollNow(); b.disabled = true; if (s) await setPoll(s, true).catch(() => {}); return }
    if (act === 'pshow' || act === 'pwheel') {
      const w = Object.values(S.polls).flatMap(x => x.wishes).find(w => w.id === b.dataset.w); if (!w) return
      const show = act === 'pwheel' || w.shown == null, wheel = act === 'pwheel' ? !w.wheel : show   // det som visas går till hjulet, tills ni väljer bort det
      b.disabled = true
      try { await call('poll_pick', { p_wish: w.id, p_show: show, p_wheel: wheel }) } catch {}
      await loadPolls(); render(); return
    }
    if (act === 'tpsnip' || act === 'tpall') { const q = S.questions.find(q => q.id === b.dataset.q); if (!q) return; if (act === 'tpsnip') snip(q, trapOf(q).step); else if (slideOf(q)) mixer().command({ cmd: 'toggle', id: 't' + slideOf(q).id }); return }
    if (act === 'mplay') { mixer().playNext(); return }
    if (act === 'undo') { await runUndo(); return }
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
        if (act === 'bzjudge') setUndo(`${teamName(b.dataset.t)}: ${b.dataset.v === 'right' ? 'rätt' : 'fel'}`, async () => { stopAuto(`${qid}:${b.dataset.t}`); await call('buzz_undo', { p_question: qid }) })
        if (act === 'bzundo') {
          const last = buzzInfo(S.buzz, qid).last
          if (last) stopAuto(`${qid}:${last.team_id}`)   // appen ska inte rätta om det ni just ångrade
          await call('buzz_undo', { p_question: qid })
        }
        if (act === 'bzreset') { await call('buzz_reset', { p_question: qid }); clearAuto(qid); ctl.send({ type: 'bzclear', q: qid }) }
      } catch {}
      await load(); render(); return
    }
    if (act === 'bigscreen') { openBigScreen(bigUrl, pickEl); return }
    if (act === 'cast') { if (caster.on) caster.stop(); else { castErr = null; castErr = await caster.start(); if (castErr) render() } return }
    if (act === 'camera') { cam.toggle(); render(); return }
    if (act === 'camshow' || act === 'camback') {
      b.disabled = true
      const cur = quiz.display || { mode: 'lobby' }
      // Tillbaka till presentationen: visa slajden du har förberett medan kameran syntes
      if (act === 'camback' && cur.back?.mode === 'slide' && S.deck.slides.length) { try { await showSlide(prepIdx(), true) } catch {} ; await load(); render(); return }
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
    if (act === 'askyes' || act === 'askno') {
      const r = S.asks.find(x => x.id === b.dataset.v), ok = act === 'askyes'; b.disabled = true
      try { if (await call('answer_join', { p_request: b.dataset.v, p_ok: ok }) === 'yes' && ok) toast(`${r?.name} är insläppt`) } catch {}
      S.askStale = true; await load(); render(); return
    }
    if (act === 'teamqr') {
      b.disabled = true
      try { const code = await call('team_code', { p_team: b.dataset.t }); teamQr = { id: b.dataset.t, url: await QRCode.toDataURL(`${location.origin}/?lag=${code}`, { margin: 1, width: 400 }) } } catch {}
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
    if (act === 'tmax') {
      const v = Math.max(1, Math.min(10, quiz.team_max + Number(b.dataset.v)))
      if (v === quiz.team_max) return
      quiz.team_max = v; maxBusy++; render()
      let ok = true
      try { await call('set_team_max', { p_quiz: quiz.id, p_max: v }) } catch { ok = false }
      maxBusy--
      if (!ok) { await load(); render() }
      return
    }
    if (act === 'reactions') {
      b.disabled = true
      try { await call('set_reactions', { p_quiz: quiz.id, p_on: !quiz.reactions_on }); quiz.reactions_on = !quiz.reactions_on } catch {}
      render(); return
    }
    if (act === 'lwrite') { pane.focus(); return }
    if (act === 'betshow') {
      b.disabled = true
      try { await call('bet_show', { p_question: b.dataset.q }) } catch { b.disabled = false; await load(); render(); return }
      await load(); render()
      const s = S.deck.slides[slideIdx()]; if (questionOf(s)?.id === b.dataset.q) await afterShow(s)   // nu får timern starta
      return
    }
    if (act === 'slides') { setList(!list); if (list) sounds.open = false; render(); return }
    if (act === 'sounds') { sounds.open = !sounds.open; if (sounds.open) setList(false); render(); return }
    if (act === 'sedit') { dlg.close(); sounds.edit(); return }
    if (act === 'scol') { dlg.close(); await colors.open(); return }
    if (act === 'pick') {
      const i = +b.dataset.n, s = S.deck.slides[i]; if (!s) return
      const live = quiz.display?.mode === 'slide'
      if (!live) setPrep(i)
      pick = live && i === slideIdx() ? null : s.id
      if (!keyboard) b.blur()   // så att mellanslag trycker på den gula knappen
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
    if (act === 'del') { showStep(stepNow() + +b.dataset.v).catch(() => {}); return }
    if (act === 'slide') {
      const n = +b.dataset.n, s = S.deck.slides[n]
      if (!b.dataset.pick) { goTo(n).catch(() => {}); return }
      // Vald i slajdlistan: det är redan två tryck, så en öppen fråga stängs direkt när en ny ska visas
      const o = roundOf(s)?.status === 'draft' && S.rounds.find(r => r.status === 'open')
      setList(false); b.disabled = true
      try { if (o) await closeAndShow(o.id, n); else await showSlide(n) } catch {}
      return
    }
    if (act === 'display' && b.dataset.m === 'slide') {
      await loadDeck()
      if (!S.deck.slides.length) { toast('Presentationen är tom. Bygg den först under Meny.'); return }
      try { await showSlide(prepIdx(), S.rounds.some(r => r.status !== 'draft')) } catch {}
      return
    }
    if (act === 'reset' || act === 'resetall') {
      if (!armed[act]) { armed[act] = true; render(); setTimeout(() => { armed[act] = false; render() }, 4000); return }
      armed[act] = false
      try { await call('reset_quiz', { p_quiz: quiz.id, p_teams: act === 'resetall' }); S.facit = {}; S.live = {}; sessionStorage.removeItem(stepKey); sessionStorage.removeItem(spinKey); setCancelled([]); parked.clear(); pane.clear(); local.command({ cmd: 'rewind' }); ctl.send({ type: 'audio', cmd: 'rewind' }); gsel = null; dlg.close(); toast('Quizet är nollställt') } catch {}
      await load(); if (S.deck.slides.length) setPrep(0); render(); return   // nästa kväll börjar på första slajden
    }
    if (act === 'pline') {
      const { mode, question } = quiz.display || {}, k = Number(b.dataset.k); if (mode !== 'reveal') return
      b.disabled = true
      try { await call('set_display', { p_quiz: quiz.id, p_display: { mode, question, ...(k ? { step: k } : {}) } }); const q = k && S.questions.find(q => q.id === question); if (q && isTrap(q)) snip(q, k) } catch {}
      await load(); render(); return
    }
    if (['accept', 'reveal'].includes(act)) {
      const q = S.questions.find(q => q.id === b.dataset.q)
      if (q && noFacit(q) && leftOf(q)) { toast('Skriv facit först, eller sätt poängen själv'); return }
      if (q?.live) await pane.flush()   // facit som just skrevs ska hinna sparas
    }
    if (['accept', 'reveal', 'display'].includes(act)) {
      b.disabled = true
      await saveChain   // låt klicken i rättningen sparas klart först
      try {
        if (act === 'reveal') {
          // Avslöja = godkänn appens förslag för frågans orättade svar, sedan visa
          const n = await approveQuestion(b.dataset.q)
          // Para ihop och Trappan avslöjas ett steg i taget med den gula knappen (inte när facit visas igen)
          const q = S.questions.find(q => q.id === b.dataset.q), step = !q.revealed_at && (isPair(q) || trapWalk(q)) ? 1 : undefined
          await call('set_display', { p_quiz: quiz.id, p_display: { mode: 'reveal', question: b.dataset.q, step } })
          if (step && isTrap(q)) snip(q, 1)
        }
        if (act === 'display') {
          if (['scores', 'podium'].includes(b.dataset.m)) setView('scen')
          const open = S.rounds.find(r => r.status === 'open') || [...S.rounds].reverse().find(r => r.status !== 'draft')
          await call('set_display', { p_quiz: quiz.id, p_display: { mode: b.dataset.m, round: open?.id } })
          // Efter prispallen väntar avslutningen, så den ligger förberedd
          const line = lineAt(S.deck), k = S.deck.slides.findIndex((s, k) => k > line && (s.kind || 'slide') === 'slide')
          if (b.dataset.m === 'podium' && line >= 0 && k >= 0 && prepIdx() < k && allDone()) setPrep(k)
        }
        if (act === 'accept') toast(`${await approveQuestion(b.dataset.q)} svar godkända`)
      } catch {}
      if (act !== 'display') ctl.send({ type: 'graded' })
      await load(); render()
      return
    }
    if (act === 'close') { b.disabled = true; await closeRound(id); return }
    if (act === 'reopen' && !armed['re' + id]) {
      armed['re' + id] = true; render()
      setTimeout(() => { armed['re' + id] = false; render() }, 4000)
      return
    }
    armed['re' + id] = false
    b.disabled = true
    try {
      if (dlg.open) dlg.close()
      await openRound(id)
    } catch {}
    await load(); render()
  }
  app.addEventListener('click', onAct); dlg.addEventListener('click', onAct)

  // Livefrågans knappar: vilka som är uppe, bonusen till dem, skicka frågan och ta tillbaka den
  async function liveAct(act, b) {
    const q = S.questions.find(q => q.id === b.dataset.q); if (!q) return
    if (act === 'lright') {
      const d = draftOf(q), i = [0, 1, 2, 3, 4, 5].find(i => String(d['o' + i] ?? '').trim() === b.dataset.v)
      pane.edit(q.id, 'right', String(i)); return
    }
    if (act === 'lalt') { const k = pane.altAdd(q.id, draftOf(q)); pressing = false; render();   // rita direkt, annars finns ingen ruta att skriva i
      document.getElementById(`lf-${q.id}-${k}`)?.focus(); return }
    if (act === 'laltdel') { pane.altDel(q.id, b.dataset.v); render(); return }
    if (act === 'lup') {
      const on = !!b.dataset.v, id = b.dataset.t, st = S.live[q.id] ??= { q: q.id, data: {}, up: [] }
      st.up = on ? [...st.up.filter(x => x !== id), id] : st.up.filter(x => x !== id)
      render()
      try { await call('live_up', { p_question: q.id, p_team: id, p_on: on }); ctl.send({ type: 'live' }) } catch {}
      await load(); render(); return
    }
    if (act === 'lbonus') {
      const got = S.bonuses.filter(x => x.question_id === q.id).map(x => x.team_id)
      const teams = upOf(q).filter(id => !got.includes(id)).map(id => S.teams.find(t => t.id === id))
      if (!teams.length) return
      b.disabled = true
      await giveBonus(teams, Number(q.live.bonus), q.id)
      b.disabled = false; return
    }
    if (act === 'lback' && !armed['lb' + q.id]) {
      armed['lb' + q.id] = true; render()
      setTimeout(() => { armed['lb' + q.id] = false; render() }, 4000); return
    }
    armed['lb' + q.id] = false; b.disabled = true
    try {
      if (act === 'lsend') {
        await pane.flush()   // det sista som skrevs ska med
        if (pane.dirty(q.id)) { toast('Det sista du skrev har inte sparats än. Försök igen strax.'); b.disabled = false; return }
        await call('live_send', { p_question: q.id })
        const secs = Number(S.deck.slides.find(s => questionOf(s) === q)?.timer)
        if (secs > 0) await call('start_timer', { p_question: q.id, p_secs: secs })
        toast('Frågan är skickad till lagen'); if (!wide()) scrollTo(0, 0)
      } else { await call('live_unsend', { p_question: q.id }); toast('Frågan är tillbakatagen') }
    } catch {}
    b.disabled = false
    await load(); render()
  }

  // En till livefråga: databasen lägger in den direkt efter, sedan visas den på storbilden och öppnas som vanligt
  async function addLive(id) {
    let slide
    try { slide = await call('live_more', { p_question: id }) } catch { await load(); render(); return }
    await load()
    const i = S.deck.slides.findIndex(s => s.id === slide), q = questionOf(S.deck.slides[i])
    if (!q) { render(); toast('Frågan är tillagd men hann inte hämtas. Ladda om sidan om den inte syns.'); return }
    setUndo(`Fråga ${q.nr} lades till`, () => call('live_less', { p_question: q.id }))
    if (!wide()) scrollTo(0, 0)
    try { await showSlide(i) } catch {}
  }
  async function dropLive(id) {
    try { await pane.flush(); await call('live_less', { p_question: id }); toast('Extrafrågan är borttagen') } catch {}
    await load(); render()
  }

  // Stäng en runda. Den gula knappen frågar inte "Säker?", i stället går det att ångra i åtta sekunder.
  // Ångra öppnar rundan igen, startar timern där den var och stänger nästa fråga om den hann öppnas.
  async function closeRound(id) {
    const r = S.rounds.find(x => x.id === id); if (!r) return
    const before = quiz.display, was = S.rounds.map(x => [x.id, x.status])
    const timers = S.timers.filter(t => ['run', 'pause'].includes(timerState(t)) && S.questions.find(q => q.id === t.q)?.round_id === id)
      .map(t => ({ q: t.q, state: timerState(t), left: Math.ceil(secsLeft(t, S.toff)) }))
    try { await call('set_round_status', { p_round: id, p_status: 'closed' }) } catch { await load(); render(); return }
    setUndo(`${r.solo ? r.name : 'Rundan'} stängdes`, async () => {
      for (const x of S.rounds.filter(x => x.status === 'open' && was.find(([i]) => i === x.id)?.[1] === 'draft')) {
        for (const q of S.questions.filter(q => q.round_id === x.id && timerOf(q.id))) await call('timer_ctl', { p_question: q.id, p_action: 'cancel' })
        await call('set_round_status', { p_round: x.id, p_status: 'draft' })
      }
      await call('set_round_status', { p_round: id, p_status: 'open' })
      for (const t of timers.filter(t => t.left >= 5)) {
        await call('start_timer', { p_question: t.q, p_secs: t.left })
        if (t.state === 'pause') await call('timer_ctl', { p_question: t.q, p_action: 'pause' })
      }
      // Hann storbilden gå vidare följer den med tillbaka till frågan
      const at = before?.mode === 'slide' && quiz.display?.mode === 'slide' && quiz.display.slide !== before.slide ? S.deck.slides.findIndex(s => s.id === before.slide) : -1
      if (at >= 0) { await load(); await showSlide(at, true) }
      if (!['slide', 'camera'].includes(before?.mode)) await call('set_display', { p_quiz: quiz.id, p_display: before || { mode: 'lobby' } })
    })
    await load(); render()
    // Står storbilden redan på nästa rundas start eller fråga öppnas den nu, när den förra är stängd
    if (quiz.display?.mode === 'slide') await afterShow(S.deck.slides[slideIdx()])
  }

  // Egna poäng på snabbhetsfrågan: skrivs i rutan och sparas när du lämnar den eller trycker Enter
  app.addEventListener('change', async e => {
    const el = e.target.closest('input[data-own="1"]'); if (!el) return
    const v = Math.max(0, Math.min(10, Math.round(Number(String(el.value).replace(',', '.')) * 2) / 2))
    if (!Number.isFinite(v)) { render(); return }
    el.disabled = true
    try { await call('set_points', { p_team: el.dataset.t, p_question: el.dataset.q, p_points: v }) } catch {}
    ctl.send({ type: 'graded' })
    await load(); render()
  })

  // Livefrågans facit i rättningen sparas medan det skrivs
  app.addEventListener('input', e => { const k = e.target.dataset.own; if (/^(facit|a\d)$/.test(k || '')) pane.edit(e.target.dataset.q, k, e.target.value) })

  // Live: ladda om när något händer, men högst några gånger i sekunden
  let t
  const soon = () => { clearTimeout(t); t = setTimeout(async () => { await load(); render() }, 250) }
  let lost = false
  sb.channel('vard')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `quiz_id=eq.${quiz.id}` }, () => { S.askStale = true; soon() })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `quiz_id=eq.${quiz.id}` }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'answers' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'votes' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bets' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'stakes' }, soon)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${quiz.id}` }, () => { S.remStale = true; soon() })
    .subscribe(s => {
      // Efter ett avbrott (t.ex. när plattan har sovit) hämtar vi allt på nytt
      if (s === 'SUBSCRIBED') { if (lost) { lost = false; S.remStale = S.askStale = true; soon() } } else lost = true
    })
  addEventListener('online', soon)
  addEventListener('offline', () => { S.offline = true; render() })
  listenBuzz(quiz.id, soon, 'spak-vard')
  listenTrap(quiz.id, soon, 'trappa-vard')
  listenPolls(quiz.id, async () => { await loadPolls(); render() }, 'asikter-vard')

  // Bläddra med piltangenterna eller en klicker när presentationen visas
  document.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select') || (e.key === ' ' && e.target.closest('button'))) return
    if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === ' ') { e.preventDefault(); if (!e.repeat) pressMain(); return }   // mellanslag = den gula knappen
    if (e.key.toLowerCase() === 'z' && undo) { e.preventDefault(); runUndo(); return }
    if (view === 'scen' && ((e.key === 'ArrowUp' && !list && wide()) || (['ArrowDown', 'Escape'].includes(e.key) && listOpen()))) { e.preventDefault(); setList(e.key === 'ArrowUp'); render(); return }
    const dir = ['ArrowRight', 'PageDown'].includes(e.key) ? 1 : ['ArrowLeft', 'PageUp'].includes(e.key) ? -1 : 0
    if (!dir) return
    e.preventDefault()
    if (e.repeat && dir > 0 && leaving()) return   // en tangent som hålls nere ska inte stänga frågan
    if (view === 'ratt') stepGrade(dir); else step(dir)
  })
  // Piltangenter och klicker i storbildsfönstret bläddrar också (fönstret är öppnat härifrån)
  window.addEventListener('message', e => {
    if (e.origin !== location.origin) return
    if (e.data?.type === 'storbild-steg') { pressMain(); return }
    if (e.data?.type !== 'storbild-nav') return
    step(e.data.dir > 0 ? 1 : -1)
  })
  // Ett steg framåt eller bakåt: på storbilden om den visar presentationen, annars i förberedelsen
  function pressMain() { document.querySelector('#kgo:not(:disabled)')?.click() }
  function stepGrade(dir) { const { list, i } = gradeNow(), q = list[i + dir]; if (q) { gsel = q.id; render() } }
  function step(dir) {
    undo = null
    if (quiz.display?.mode === 'camera') return
    const live = quiz.display?.mode === 'slide', i = (live ? slideIdx() : prepIdx()) + dir
    // Delmomenten på slajden kommer först, sedan nästa slajd
    if (live && !listOpen() && (dir > 0 ? stepNow() < stepsIn(S.deck.slides[i - 1]) : stepNow() > 0)) { showStep(stepNow() + dir).catch(() => {}); return }
    // Trappan: klickern visar nästa ledtråd. Har alla lag låst går den vidare till nästa slajd.
    if (live && !listOpen() && dir > 0 && trapSoon()) { trapReady().then(q => { if (q) nextClue(q) }); return }
    const tq = live && !listOpen() && dir > 0 && trapLeft()
    if (tq && !(trapOf(tq).step && trapLocked(tq))) { nextClue(tq); return }
    // Snurrhjulet: klickern snurrar det, och väntar tills det har stannat
    const wh = live && !listOpen() && dir > 0 && wheelState()
    if (wh && !wh.spun) { spinWheel().catch(() => {}); return }
    if (wh?.busy) return
    // Åsikter: första trycket stänger och visar resultatet, nästa går vidare
    if (live && !listOpen() && dir > 0 && pollState()?.open) { closePoll(); return }
    if (i < 0 || i >= S.deck.slides.length) return
    if (live && dir > 0 && stopHere(i - 1)) { toast('Här börjar rättningen. Avslutningen kommer efter prispallen.'); return }
    if (live) goTo(i).catch(() => {}); else setPrep(i)
  }
  // Nedräkningen i timerraden, och en koll mot databasen när en timer når noll
  let asked = 0, retry = 0
  setInterval(async () => {
    tickTimers()
    const due = S.timers.some(t => timerState(t) === 'run' && secsLeft(t, S.toff) <= 0)
    ctl.set({ big: bigScreenOpen() || caster.on })
    if (S.offline && Date.now() - retry > 3000) { retry = Date.now(); await load(); render() }
    if (due && Date.now() - asked > 2000) { asked = Date.now(); await load(); render() }
  }, 250)
  // Vilka mobiler som är igång just nu (de hör av sig var 15:e sekund)
  setInterval(async () => {
    if (document.visibilityState !== 'visible' || !S.teams.length || S.offline) return
    const { data } = await sb.from('members').select('id, last_seen, ashore').in('team_id', S.teams.map(t => t.id))
    if (!data) return
    data.forEach(x => { const m = S.members.find(m => m.id === x.id); if (m) Object.assign(m, x) }); render()
  }, 15000)
  keepAwake()
  document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible') { S.remStale = true; await Promise.all([load(), loadDeck(), sounds.load(), colors.load()]); render() } })

  await Promise.all([load(), loadDeck(), wheelFont(), sounds.load(), colors.load()]); await loadPolls(); S.ready = true; loadAudio(); render()
  if (!device) caster.resume()
}
