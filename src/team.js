// Lagets vy i mobilen: skapa eller gå med i ett lag, och spela rundorna tillsammans.
import QRCode from 'qrcode'
import { sb, ensurePlayer, joinPrivate } from './supabase.js'
import { esc, nice, toast, call, qlabel, vibb } from './ui.js'
import { numberQuestions, revealedQuestion, findRevealed, stripNo } from './numbers.js'
import { fx, linesTxt, isOrd, isSld, isPin, isBrain, isBuzz, isPair, brainBonus, norm, sldFmt } from './grade.js'
import { isMulti, ballot, multiTally, listTxt, chipsHTML, hasPics } from './mc.js'
import { answerHTML, fullPoints } from './facit.js'
import { isBetting, betTally, betDelta, betPickHTML, stakeTxt, fetchBets, EMPTY_BET } from './bet.js'
import { isTrap, fetchTrap, listenTrap, trapView, trapCard, trapPts, trapFull, fillTrap } from './trap.js'
import { fetchBuzz, listenBuzz, buzzInfo, fmtMs } from './buzz.js'
import { showSlideIn, liveSlide, slideExtra } from './slides.js'
import { wheelOf, wheelCard, spinWatch } from './wheel.js'
import { pollOf, pollCard, fetchPoll, listenPolls } from './poll.js'
import { createPlayer, stepOf, bindSeen, seen } from './anim.js'
import { flagSVG, flagOf, sameFlag, patternInfo, FLAG_COLORS, FLAG_PATTERNS, FLAG_EMOJI_GROUPS } from './flag.js'
import { fetchTimers, timerState, secsLeft, fmtSecs } from './timer.js'
import { reactionBar } from './reactions.js'
import { installCard, installLink } from './install.js'
import './lag.css'
import { pairBoard, pairCount, EMPTY_PAIR } from './pair.js'
import { cardHTML, isIdle, pinEdge, PIN_EDGES, drawOpts, ordHTML, sldHTML, pinHTML, sldSnap, MEMBER_COLORS, EMPTY_TEXT, EMPTY_TRAP, EMPTY_MC, EMPTY_ORD, EMPTY_SLD, EMPTY_PIN, EMPTY_BRAIN, brainListHTML, leverHTML, queueHTML } from './qcards.js'

// Telefonen kommer ihåg vilket lag den är med i, så att man hamnar rätt även om fliken stängs,
// sidan laddas om eller man öppnar Quizahoy från hemskärmen.
const SAVED = 'quizahoy-lag'
export function savedTeam() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVED))
    return s && Date.now() - s.at < 12 * 3600e3 ? s : null   // bara samma kväll
  } catch { return null }
}
const saveTeam = (quiz, lag, name) => { try { localStorage.setItem(SAVED, JSON.stringify({ quiz, lag, name, at: Date.now() })) } catch {} }
// Glöm laget och det som sparats från kvällen, när laget är borttaget
const forgetTeam = () => { try { Object.keys(localStorage).filter(k => k === SAVED || k.startsWith('avslojat-')).forEach(k => localStorage.removeItem(k)) } catch {} }
// Värdarna har nollställt quizet och tagit bort lagen: säg det, och gå vidare till startsidan
function endedView(app) {
  forgetTeam()
  app.innerHTML = `<p class="kick">Quizahoy</p><h1>Det här quizet är slut</h1>
    <p>Tack för att du var med! Ska du spela igen skannar du bara den nya QR-koden.</p>
    <a class="pri btn" href="/?app">Till startsidan</a>`
  setTimeout(() => location.replace('/?app'), 6000)
}
// Adressen pekar alltid på laget (?lag=KOD), så omladdning och hemskärmsikonen hittar tillbaka
function teamUrl(lag) {
  const p = new URLSearchParams(location.search); p.delete('quiz'); p.set('lag', lag)
  history.replaceState(null, '', location.pathname + '?' + p)
}

export async function teamApp(app, quizCode, teamCode) {
  const user = await ensurePlayer()
  // Laget avgör vilket quiz det gäller, oavsett vad som står i adressen
  let team = null
  if (teamCode) {
    const { data, error } = await sb.rpc('team_by_code', { p_code: teamCode })
    if (error) throw error   // dålig uppkoppling är inte samma sak som att laget är borta
    team = data
    if (team?.quiz) quizCode = team.quiz
  }
  // Lagets adress, men laget finns inte längre. Var telefonen med i det är quizet slut, annars är koden fel.
  if (teamCode && !team && new URLSearchParams(location.search).has('lag')) {
    let old = null
    try { old = JSON.parse(localStorage.getItem(SAVED)) } catch {}
    return old?.lag === teamCode ? endedView(app) : joinView(app, null)
  }
  const me = await call('my_team', { p_quiz_code: quizCode })
  if (me && (!team || me.team_id === team.id)) return teamView(app, me, user)
  if (team) return joinView(app, team)
  // Har telefonen bett om att få gå med i ett lag väntar den vidare, även efter en omladdning
  const wanted = new URLSearchParams(location.search).get('be')
  const { data: st } = await sb.rpc('join_status', { p_quiz_code: quizCode })
  if (st?.ask && (st.ask.status === 'waiting' || st.ask.team_id === wanted)) return waitView(app, quizCode, st.ask)
  if (wanted) {
    const { data: t, error } = await sb.from('teams').select('id, name, quiz_id').eq('id', wanted).maybeSingle()
    if (error) throw error
    if (t) return joinView(app, t, quizCode)
  }
  // Telefonen minns ett lag som inte finns längre (quizet nollställt): glöm det och visa startsidan
  if (teamCode) forgetTeam()
  if (teamCode || new URLSearchParams(location.search).has('app')) { const { startPage } = await import('./start.js'); return startPage(app) }
  createView(app, quizCode)
}

// Färgen på telefonens kant när hela skärmen har en färg (lagradens färg i lag.css)
const EDGE = { right: '#10633d', half: '#794a05', wrong: '#870f22', gold: '#ffe07a' }
// En liten QR-kod som ikon
const QRICON = '<svg class="qri" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M1 1h7v7H1zM3 3v3h3V3zM12 1h7v7h-7zM14 3v3h3V3zM1 12h7v7H1zM3 14v3h3v-3zM11 11h3v3h-3zM16 11h3v3h-3zM14 14h2v2h-2zM11 16h3v3h-3zM16 16h3v3h-3z"/></svg>'

// En liten skärm med ett streck över när bilden är släckt
const PICICON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M9 21h6"/><path class="slash" d="M3 21L21 2"/></svg>'
// Var och en kan släcka storbildens bild på sin egen telefon. Valet gäller samma kväll, sedan är bilden tänd igen.
const PICOFF = 'quizahoy-bild-av'
// Ljust eller mörkt läge på den egna telefonen. Mörkt från början (sätts i index.html), valet sparas i telefonen.
const TEMA = 'lag-tema'
const isDark = () => document.documentElement.dataset.theme !== 'light'
const temaLabel = () => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${isDark()
  ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'
  : '<path d="M20 14A8 8 0 1110 4a7 7 0 0010 10z"/>'}</svg>${isDark() ? 'Byt till ljust läge' : 'Byt till mörkt läge'}`
const picIsOff = () => { try { return Date.now() - Number(localStorage.getItem(PICOFF)) < 12 * 3600e3 } catch { return false } }

// Står vid namnfältet. Länken öppnas i en egen flik, så att det som är ifyllt ligger kvar.
const nameInfo = '<p class="mut small nameinfo" id="nameinfo">Vi sparar ditt namn och lagets svar i 30 dagar. Ett smeknamn går lika bra. <a href="/?uppgifter" target="_blank" rel="noopener">Läs mer</a></p>'

// ---------- Skapa lag ----------
function createView(app, quizCode) {
  app.innerHTML = `
    <p class="kick">Välkommen till kvällens quiz</p>
    <h1>Skapa ert lag</h1>
    <form id="f">
      <label for="team">Lagnamn</label>
      <input id="team" maxlength="40" autocomplete="off" required>
      <label for="name">Ditt namn</label>
      <input id="name" maxlength="30" autocomplete="given-name" aria-describedby="nameinfo" required>
      ${nameInfo}
      <button class="pri" id="go">Skapa lag</button>
      <div id="msg"></div>
    </form>
    <p class="mut">Den som skapar laget blir kapten. Sedan scannar lagkamraterna lagets egen QR-kod.</p>`
  // Telefonen var med i ett lag men känns inte igen längre (ny webbläsare, appen på hemskärmen)
  const old = savedTeam()
  if (old?.quiz === quizCode && old.lag) {
    app.insertAdjacentHTML('afterbegin', `<div class="card backcard"><p><b>Var du med i ${esc(old.name || 'ett lag')}?</b></p>
      <a class="pri btn" href="?lag=${encodeURIComponent(old.lag)}">Tillbaka till laget</a></div>`)
  }
  teamPicker(app, quizCode)
  form(app, () => call('create_team', { p_quiz_code: quizCode, p_team_name: val('team'), p_member_name: val('name') }))
}

// Den som skannar storbilden i stället för kaptenens mobil ska inte råka skapa laget en gång till.
// Därför visas lagen som redan finns överst, och listan fylls på medan sidan är öppen.
async function teamPicker(app, quizCode) {
  const h1 = app.querySelector('h1'), kick = app.querySelector('.kick'), box = document.createElement('div')
  kick.after(box)
  let shown = '', timer
  const draw = async () => {
    if (!box.isConnected) return clearInterval(timer)
    if (document.hidden) return
    const { data: z } = await sb.from('quizzes').select('id, team_max').eq('join_code', quizCode).maybeSingle()
    if (!z) return
    const { data: teams } = await sb.from('teams').select('id, name, flag').eq('quiz_id', z.id).order('created_at')
    if (!teams?.length) return
    const { data: mem } = await sb.from('members').select('team_id').in('team_id', teams.map(t => t.id))
    if (!mem || !box.isConnected) return
    const n = t => mem.filter(m => m.team_id === t.id).length
    const h = `<h1>Är ditt lag redan här?</h1><p class="mut">Tryck på laget och be om att få gå med. Eller skanna lagets QR-kod, så är du med direkt.</p>
      <div class="teamlist">${teams.map(t => `<a href="?quiz=${encodeURIComponent(quizCode)}&be=${t.id}">${flagSVG(t.flag, t.name, 'fsmall')}<span>${esc(t.name)}</span><small>${n(t) >= z.team_max ? 'Fullt' : `${n(t)} av ${z.team_max}`}</small></a>`).join('')}</div>`
    if (h === shown) return
    shown = h; box.innerHTML = h
    h1.textContent = 'Annars: skapa ett nytt lag'; h1.classList.add('second')
  }
  timer = setInterval(() => draw().catch(() => {}), 5000)
  await draw().catch(() => {})
}

// ---------- Gå med via lagets QR, eller be om att få gå med ----------
// Den som redan är med men har bytt webbläsare, rensat eller öppnat appen från hemskärmen
// trycker på sitt namn och får tillbaka sin plats, med roll och allt laget har gjort.
// Utan lagets kod (askQuiz = quizets kod) skickas en fråga till laget i stället.
async function joinView(app, team, askQuiz) {
  if (!team) {
    app.innerHTML = `<h1>Hittar inte laget</h1><p>QR-koden verkar inte stämma. Be kaptenen visa den igen.</p>
      <a class="pri btn" href="/?app">Till startsidan</a>`
    return
  }
  const { data: mem } = await sb.from('members').select('id, name, last_seen, ashore').eq('team_id', team.id).order('joined_at')
  const members = mem || []
  const here = m => !m.ashore && Date.now() - new Date(m.last_seen).getTime() < 40000
  const { data: z } = await sb.from('quizzes').select('team_max').eq('id', team.quiz_id).maybeSingle()
  const max = z?.team_max || 5, full = members.length >= max
  app.innerHTML = `
    <p class="kick">${askQuiz ? 'Be om att få gå med' : 'Du har scannat lagets QR-kod'}</p>
    <h1>${full ? '' : 'Gå med i '}${esc(team.name)}</h1>
    ${members.length ? `<div class="card backcard"><p><b>Redan med i laget?</b> Tryck på ditt namn så ${askQuiz ? 'frågar vi laget om du får din plats tillbaka' : 'kommer du tillbaka till din plats'}.</p>
      <div class="backlist">${members.map(m => `<button class="sec" data-m="${m.id}" data-here="${here(m) ? 1 : ''}">${esc(m.name)}${here(m) ? ' <span class="mut">(inne nu)</span>' : ''}</button>`).join('')}</div>
      <p class="mut" id="backmsg"></p></div>` : ''}
    ${full ? `<p class="mut">Laget är fullt, max ${max} i varje lag.</p>` : `
    <form id="f">
      ${members.length ? '<h2>Ny i laget?</h2>' : ''}
      <label for="name">Ditt namn</label>
      <input id="name" maxlength="30" autocomplete="given-name" aria-describedby="nameinfo" required>
      ${nameInfo}
      <button class="pri" id="go">${askQuiz ? 'Be om att få gå med' : 'Gå med'}</button>
      <div id="msg"></div>
    </form>`}
    ${askQuiz ? `<p class="mut">Kaptenen eller styrmannen släpper in dig. Sitter ni bredvid varandra går det snabbare att skanna lagets QR-kod.</p>
      <a class="sec btn" href="?quiz=${encodeURIComponent(askQuiz)}">Tillbaka</a>` : ''}`
  const ask = async args => { await call('ask_join', { p_team: team.id, ...args }); return waitView(app, askQuiz, { team: team.name, team_id: team.id, status: 'waiting' }) }
  let armed = null
  app.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', async () => {
    const m = members.find(x => x.id === b.dataset.m)
    // Någon är inne som den personen just nu: fråga en gång till, så man inte råkar ta någon annans plats
    if (b.dataset.here && armed !== m.id) {
      armed = m.id
      document.getElementById('backmsg').textContent = `${m.name} är inne på en annan telefon just nu. Är det du? Tryck på namnet igen, så ${askQuiz ? 'frågar vi laget' : 'flyttar du hit'}.`
      return
    }
    b.disabled = true
    if (askQuiz) return ask({ p_name: m.name, p_member: m.id }).catch(() => { b.disabled = false })
    try { done(app, await call('reclaim_member', { p_team_code: team.join_code, p_member: m.id })) } catch { b.disabled = false }
  }))
  if (full) return
  if (!askQuiz) return form(app, () => call('join_team', { p_team_code: team.join_code, p_member_name: val('name') }))
  const f = document.getElementById('f'), go = document.getElementById('go')
  f.onsubmit = e => { e.preventDefault(); go.disabled = true; ask({ p_name: val('name') }).catch(() => { go.disabled = false }) }
}

// Väntar på att laget svarar. Sidan fortsätter att titta även efter ett nej, för värdarna kan släppa in ändå.
function waitView(app, quizCode, ask) {
  const home = `?quiz=${encodeURIComponent(quizCode)}`
  history.replaceState(null, '', `${location.pathname}${home}&be=${ask.team_id}`)
  let shown = null, busy = false
  const draw = status => {
    if (status === shown) return
    shown = status
    app.innerHTML = status === 'waiting' ? `<p class="kick">Be om att få gå med</p>
        <h1>Väntar på ${esc(ask.team)}</h1>
        <p>Kaptenen och styrmannen ser din fråga i sina mobiler. Du kommer in så fort någon av dem släpper in dig.</p>
        <p class="waitdots" aria-hidden="true"><i></i><i></i><i></i></p>
        <p class="mut">Har du bråttom? Skanna lagets QR-kod, så är du med direkt.</p>
        <button class="sec" id="undoask">Ångra och välj ett annat lag</button>`
      : `<p class="kick">Be om att få gå med</p>
        <h1>${esc(ask.team)} sa nej den här gången</h1>
        <p>Blev det fel? Skanna lagets QR-kod, eller säg till Marcus eller Simon. De kan släppa in dig, och då kommer du in här av dig själv.</p>
        <a class="pri btn" href="${home}">Välj ett annat lag</a>`
    const u = document.getElementById('undoask')
    if (u) u.onclick = async () => { u.disabled = true; try { await call('cancel_join', { p_quiz_code: quizCode }); stop(); location.href = home } catch { u.disabled = false } }
  }
  const look = async () => {
    if (busy || document.hidden) return
    busy = true
    const { data, error } = await sb.rpc('join_status', { p_quiz_code: quizCode })
    busy = false
    if (error || !data || over) return
    if (data.me) { stop(); done(app, data.me); return }
    if (!data.ask) { stop(); location.replace(home); return }   // laget eller frågan finns inte längre
    if (data.ask.team_id === ask.team_id) draw(data.ask.status)
  }
  let over = false
  const timer = setInterval(look, 3000)
  const stop = () => { over = true; clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  document.addEventListener('visibilitychange', look)
  draw(ask.status)
}

const val = id => document.getElementById(id).value.trim()

function form(app, send) {
  const f = document.getElementById('f'), go = document.getElementById('go')
  f.addEventListener('submit', async e => {
    e.preventDefault()
    go.disabled = true
    try {
      done(app, await send())
    } catch { go.disabled = false }
  })
}
async function done(app, me) {
  teamView(app, me, (await sb.auth.getSession()).data.session?.user)
}

// ---------- Lagets vy ----------
function teamView(app, me, user) {
  const S = { team: null, members: [], online: new Set(), synced: false, rounds: [], questions: [], answers: {}, votes: [], props: [], built: null, code: null, display: null, timers: [], toff: 0, buzz: null, trap: null }
  const pending = {}   // fält som jag håller på att skriva i och som inte sparats än
  const timers = {}
  const flushers = {}  // sparningar som väntar; skickas direkt om sidan stängs eller telefonen låses
  const typing = {}    // vem som skriver i vilket fält just nu (från lagkamraterna)
  let picOff = picIsOff()   // har jag släckt storbildens bild på min telefon?
  const revealed = JSON.parse(localStorage.getItem(`avslojat-${me.team_id}`) || '{}')   // fråga -> {points, max, d, final, marks}, sparas först när frågan avslöjas

  app.innerHTML = `
    <div id="conn" class="conn" hidden></div>
    <div id="bar"><button id="barb" aria-haspopup="dialog" aria-label="Visa laget"></button><button id="pic" hidden>${PICICON}</button></div>
    <div id="ask" role="status" hidden></div>
    <div id="install"></div>
    <div id="testtag" class="testtag" hidden>🧪 Test</div>
    <div id="crew"><div class="crewin">
      <p class="kick" id="kick"></p>
      <h1 class="tnamerow"><span id="tflag"></span><span id="tname"></span></h1>
      <details id="qrbox" class="qrd"><summary id="qrsum">${QRICON}<span id="qrsumt"></span></summary>
      <p id="qrhead" class="qrhead" hidden>📣 Visa den här för ditt lag</p>
      <div class="qr"><img id="qr" alt="Lagets QR-kod"><p id="qrtext"></p></div></details>
      <ul class="members" id="mem"></ul>
      <div id="ship"></div>
      <div id="crewx"></div>
      <button class="sec" id="crewclose">Stäng</button></div></div>
    <div id="flagbox"></div>
    <div id="ashore"></div>
    <div id="slide"></div>
    <button id="newq" hidden></button>
    <div id="play"></div>
    <div id="tail"><button class="link" id="tema">${temaLabel()}</button>
    <button class="link" id="instlink" hidden>📲 Lägg Quizahoy på hemskärmen</button>
    <button class="link" id="home">Fel lag? Till startsidan</button>
    <button class="link" id="reset" hidden>🧪 Börja om på den här telefonen</button></div>`
  const $ = id => document.getElementById(id)
  // Skriv bara om innehållet när det har ändrats, så att en knapp inte byts ut mitt under ett tryck
  const put = (el, h) => { if (el && el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h } }
  document.body.classList.add('team')

  // --- Lagpanelen: medlemmar, QR-kod och Lämna skutan ---
  // Innan quizet börjar ligger allt framme. Under quizet ryms laget på en rad, och panelen öppnas med ett tryck.
  function crewOpen(on) {
    $('crew').classList.toggle('open', on)
    if (on) { $('qrbox').open = true; $('crew').setAttribute('role', 'dialog'); $('crew').setAttribute('aria-label', 'Laget'); $('crewclose').focus({ preventScroll: true }); $('crew').querySelector('.crewin').scrollTop = 0 }
    else { $('crew').removeAttribute('role'); $('crew').removeAttribute('aria-label') }
  }
  function setGame(on) {
    if (document.body.classList.contains('game') === on) return
    document.body.classList.toggle('game', on); crewOpen(false); edge()
    const to = $(on ? 'crewx' : 'tail')
    ;['tema', 'instlink', 'home', 'reset'].forEach(id => to.append($(id)))
    // Under quizet ligger frågan om att gå med ovanpå lagraden, så att inget på sidan flyttar sig medan någon svarar
    on ? $('bar').append($('ask')) : $('bar').after($('ask'))
  }
  edge()
  $('barb').onclick = () => crewOpen(true)
  $('pic').onclick = () => {
    picOff = !picOff
    try { picOff ? localStorage.setItem(PICOFF, Date.now()) : localStorage.removeItem(PICOFF) } catch {}
    drawSlide()
    if (picOff) toast('Bilden är släckt hos dig')
  }
  $('tema').onclick = () => {
    const t = isDark() ? 'light' : 'dark'
    document.documentElement.dataset.theme = t
    try { localStorage.setItem(TEMA, t) } catch {}
    $('tema').innerHTML = temaLabel(); edge()
  }
  $('crewclose').onclick = () => { crewOpen(false); $('barb').focus() }
  $('crew').addEventListener('click', e => { if (e.target === $('crew')) crewOpen(false) })
  addEventListener('keydown', e => { if (e.key === 'Escape') $('crew')?.classList.contains('open') && crewOpen(false) })
  // Telefonens rad högst upp (klockan, batteriet) får samma färg som sidan
  function edge(reset) {
    const m = document.querySelector('meta[name=theme-color]'); if (!m) return
    const b = document.body.classList, k = Object.keys(EDGE).find(k => b.contains(`f-${k}`))
    const c = reset ? '#b0122e' : k ? EDGE[k] : isDark() ? (b.contains('game') ? '#1d1115' : '#120a0c') : '#ffffff'
    if (m.content !== c) m.content = c
  }
  // Hela skärmen i en färg: right, half, wrong, gold eller '' (ingen)
  const flood = c => { for (const k of ['right', 'half', 'wrong', 'gold']) document.body.classList.toggle(`f-${k}`, c === k); document.body.classList.toggle('flood', !!c); edge() }
  // Sidan lämnas (flyttad till ett annat lag eller en annan telefon): ta bort spelläget
  const leaveView = () => { flood(''); document.body.classList.remove('team', 'game'); edge(true); S.rx?.set(false) }

  // --- Hämta data ---
  async function loadTeam() {
    const { data } = await sb.from('teams').select('id, name, quiz_id, flag, flag_open, flag_ready, roster_rev').eq('id', me.team_id).single()
    const { data: code, error } = await sb.rpc('team_code', { p_team: me.team_id })
    if (error) throw error
    S.team = data; S.lag = code
    await loadOthers()
    const { data: z } = await sb.from('quizzes').select('join_code, reactions_on, test_mode, team_max, teams_rev').eq('id', data.quiz_id).single()
    S.code = z?.join_code
    S.reactOn = z?.reactions_on !== false
    S.max = z?.team_max || S.max || 5
    S.teamsRev = z?.teams_rev
    setTest(z?.test_mode)
    if (code) { saveTeam(S.code, code, data.name); teamUrl(code) }
  }
  // Vad storbilden visar just nu (används för att visa ställningen i mobilen)
  async function loadDisplay() {
    const { data } = await sb.rpc('public_display', { p_quiz_code: S.code })
    if (data?.mode === 'reveal') data.qid = await revealedQuestion(data.quiz_id)
    if (data) data.slide = liveSlide(data.slide, data.live)
    if (data?.mode === 'slide' && pollOf(data.slide)) await loadPoll(data.slide.id)
    S.display = data
  }
  // De andra lagens flaggor, så att kaptenen kan få en knuff om flaggan redan är tagen
  async function loadOthers() {
    const { data } = await sb.from('teams').select('id, name, flag').eq('quiz_id', S.team.quiz_id)
    S.others = (data || []).filter(t => t.id !== me.team_id)
  }
  async function loadFlags() {
    const { data } = await sb.from('teams').select('id, name, flag, flag_open, flag_ready').eq('quiz_id', S.team.quiz_id)
    const mine = (data || []).find(t => t.id === me.team_id)
    if (mine) S.team = { ...S.team, ...mine, flag: flagPending ? S.team.flag : mine.flag }
    S.others = (data || []).filter(t => t.id !== me.team_id)
  }
  async function loadMembers() {
    const [{ data }, { data: seat }, { data: asks }] = await Promise.all([
      sb.from('members').select('id, name, joined_at, ashore').eq('team_id', me.team_id).order('joined_at'),
      sb.rpc('my_seat', { p_member: me.member_id }), sb.rpc('team_requests', { p_team: me.team_id })])
    S.members = data || []
    S.asks = asks || []
    if (seat === false) seatMoved()
    if (data && !S.members.some(m => m.id === me.member_id)) checkHostMoved()
  }
  // Testläget: bara då syns "Börja om på den här telefonen" (och ett litet Test-märke)
  function setTest(on) {
    S.test = !!on
    if ($('reset')) $('reset').hidden = !S.test
    if ($('testtag')) $('testtag').hidden = !S.test
  }
  // Har värdarna flyttat mig till ett annat lag? Då byter telefonen lag av sig själv.
  async function checkHostMoved() {
    if (moved || !S.code) return
    const { data: now, error } = await sb.rpc('my_team', { p_quiz_code: S.code })
    if (error || now?.team_id === me.team_id) return
    if (!now) {
      // Inget lag alls: är laget borttaget är quizet slut. Ett fel på nätet räknas inte.
      const { data: left, error: off } = await sb.from('teams').select('id').eq('id', me.team_id).maybeSingle()
      if (off || left || moved) return
      const { data: more } = await sb.from('teams').select('id').eq('quiz_id', S.team.quiz_id).limit(1)
      if (moved) return
      moved = true
      leaveLive()
      leaveView(); more?.length ? removedView() : endedView(app)
      return
    }
    const [{ data: t }, { data: lag }] = await Promise.all([sb.from('teams').select('name').eq('id', now.team_id).maybeSingle(), sb.rpc('team_code', { p_team: now.team_id })])
    if (!t || !lag || moved) return
    moved = true
    leaveLive()
    leaveView()
    saveTeam(S.code, lag, t.name)
    app.innerHTML = `<p class="kick">Quizahoy</p><h1>Du har bytt lag</h1>
      <p>Värdarna har flyttat dig till <b>${esc(t.name)}</b>. Välkommen ombord!</p>
      <a class="pri btn" href="?lag=${encodeURIComponent(lag)}">Till ${esc(t.name)}</a>`
    setTimeout(() => { location.href = location.pathname + '?lag=' + encodeURIComponent(lag) }, 2500)
  }
  // Värdarna har tagit bort laget mitt under quizet. Ångrar de sig är man tillbaka av sig själv.
  function removedView() {
    app.innerHTML = `<p class="kick">Quizahoy</p><h1>Laget är borttaget</h1>
      <p>Värdarna har tagit bort <b>${esc(S.team.name)}</b> från quizet. Blev det fel? Säg till dem, så kommer laget tillbaka här av sig självt.</p>
      <a class="pri btn" href="?quiz=${encodeURIComponent(S.code)}">Välj ett annat lag</a>`
    setInterval(async () => {
      if (document.hidden) return
      const { data } = await sb.rpc('my_team', { p_quiz_code: S.code })
      if (data) location.reload()
    }, 5000)
  }
  // Har jag fortsatt på en annan telefon (eller i appen på hemskärmen)? Då lämnar den här sidan över.
  let moved = false
  const leaveLive = () => { for (const c of [S.ch, S.room]) try { sb.removeChannel(c) } catch {} }
  function seatMoved() {
    if (moved) return
    moved = true
    leaveLive()
    leaveView()
    app.innerHTML = `<p class="kick">Quizahoy</p><h1>Du fortsätter på en annan skärm</h1>
      <p>Din plats i laget har flyttats till en annan telefon eller till appen på hemskärmen. Allt laget har gjort finns kvar där.</p>
      <a class="pri btn" href="?lag=${encodeURIComponent(S.lag || '')}">Fortsätt här i stället</a>`
  }
  async function loadRounds() {
    const { data } = await sb.from('rounds').select('id, position, title, status').eq('quiz_id', S.team.quiz_id).order('position')
    S.rounds = data || []
  }
  // Rundan som visas: den öppna, annars den senast stängda
  const current = () => S.rounds.find(r => r.status === 'open') || [...S.rounds].reverse().find(r => r.status === 'closed') || null

  async function loadPlay() {
    const r = current()
    if (!r) { S.questions = []; return }
    // Numren räknas på hela quizet, men bara innehållet i de frågor som laget får se hämtas:
    // den öppna rundans, eller alla stängda (så att avslöjandet hittar rätt fråga, vilken runda den än låg i)
    const show = r.status === 'open' ? [r] : S.rounds.filter(x => x.status === 'closed')
    const [{ data: all }, { data: qs }] = await Promise.all([
      sb.rpc('question_slots', { p_quiz: S.team.quiz_id }),
      sb.from('questions').select('id, round_id, position, kind, label, fields, options, layout, live, bet, revealed_at').in('round_id', show.map(x => x.id))
    ])
    // Frågor som lagen satsar på går inte att läsa än. Då får mobilen bara kategorin och taket.
    const hid = r.status === 'open' && (all || []).some(x => x.round_id === r.id && !(qs || []).some(q => q.id === x.id)) ? await fetchBets(S.team.quiz_id) || [] : []
    for (const x of hid) if (x.round_id === r.id && qs && !qs.some(q => q.id === x.id)) qs.push({ id: x.id, round_id: x.round_id, position: x.position, kind: 'text', label: x.cat, fields: [], options: [], bet: { cat: x.cat, max: x.max } })
    const nrs = Object.fromEntries(numberQuestions(S.rounds, all || []).map(q => [q.id, q.nr]))
    S.questions = (qs || []).map(q => ({ ...q, nr: nrs[q.id] })).sort((a, b) => a.nr - b.nr)
    // Har quizet nollställts är frågan inte avslöjad längre. Då glömmer mobilen facit den sparat.
    S.questions.forEach(q => { if (!q.revealed_at) delete revealed[q.id] })
    const ids = S.questions.map(q => q.id)
    if (!ids.length) return
    const [a, v, p, b, s] = await Promise.all([
      sb.from('answers').select('*').eq('team_id', me.team_id).in('question_id', ids),
      sb.from('votes').select('*').eq('team_id', me.team_id).in('question_id', ids),
      sb.from('proposals').select('*').eq('team_id', me.team_id).in('question_id', ids),
      ...(S.questions.some(q => q.bet) ? ['bets', 'stakes'].map(t => sb.from(t).select('*').eq('team_id', me.team_id).in('question_id', ids)) : [])
    ])
    if (!b || b.data) S.bets = b?.data || []
    if (!s || s.data) S.stakes = s?.data || []
    S.props = p.data || []
    S.answers = {}; (a.data || []).forEach(x => { S.answers[x.question_id] = x })
    S.votes = v.data || []
  }

  // Timrarna på frågorna (databasens klocka, så alla telefoner visar samma sekund)
  async function loadTimers() {
    const t = await fetchTimers(S.team.quiz_id)
    if (t) { S.timers = t.list; S.toff = t.off }
  }

  // Snabbhetsfrågan: spaken och kön (samma för alla lag)
  async function loadBuzz() {
    const b = await fetchBuzz(S.team.quiz_id)
    if (b) S.buzz = b
  }
  // Trappan: ledtrådarna som har visats, och lagen som har låst
  async function loadTrap() {
    const t = await fetchTrap(S.team.quiz_id)
    if (t) S.trap = t
  }
  const trapOf = q => trapView(q, S.trap, id => { const t = id === me.team_id ? S.team : (S.others || []).find(t => t.id === id); return t ? flagSVG(t.flag, t.name, 'fchip') : '' })
  const teamName = id => id === me.team_id ? S.team?.name : (S.others || []).find(t => t.id === id)?.name || 'Ett lag'

  // --- Vem är aktiv, kapten och styrman ---
  // Den som har gått i land (Lämna skutan) räknas som borta tills hen tar tillbaka rodret
  const isOn = m => !m.ashore && (!S.synced || S.online.has(m.id))
  const active = () => S.members.filter(isOn)
  const captainId = () => (active()[0] || S.members.find(m => !m.ashore) || S.members[0])?.id
  const nameOf = id => S.members.find(m => m.id === id)?.name || '?'

  // --- Rita lagdelen ---
  function drawHeader() {
    if (!S.team || moved) return
    const act = active(), cap = captainId(), sty = act[1]?.id
    $('tname').textContent = S.team.name
    $('tflag').innerHTML = flagSVG(S.team.flag, S.team.name, 'fsmall')
    drawFlag()
    $('mem').innerHTML = S.members.map(m => `
      <li class="${isOn(m) ? '' : 'off'}"><span class="dot"></span><span>${esc(m.name)}</span>
        ${m.id === cap ? '<span class="role">Kapten</span>' : m.id === sty ? '<span class="role">Styrman</span>' : ''}
        ${m.id === me.member_id ? '<span class="me">(du)</span>' : ''}${m.ashore ? '<span class="me">⚓ i land</span>' : isOn(m) ? '' : '<span class="me">borta</span>'}
      </li>`).join('')
    drawShip(); drawBar(); drawAsk()
    // Kaptenen är den som visar lagets kod för resten av laget, så där står det extra tydligt
    const capNow = cap === me.member_id
    $('qrbox').classList.toggle('capqr', capNow)
    $('qrhead').hidden = !capNow
    $('qrsumt').textContent = 'Lagets QR-kod'
    // Finns det plats i laget ligger koden framme. När laget är fullt fälls den ihop, men går att öppna.
    const full = S.members.length >= S.max
    if (S.full !== full) { S.full = full; $('qrbox').open = !full }
    $('qrtext').textContent = capNow
      ? `Lagkamraterna skannar den här koden med mobilkameran, inte storbilden. ${S.members.length <= S.max ? `${S.members.length} av ${S.max}` : S.members.length} i laget.`
      : `Lagkamrater scannar den här koden för att gå med. ${S.members.length <= S.max ? `${S.members.length} av ${S.max}` : S.members.length} i laget.`
  }

  // --- Någon vill gå med: kaptenen och styrmannen släpper in eller säger nej, först till kvarn ---
  let askSeen = '', askBusy = false
  function drawAsk() {
    const el = $('ask'), r = S.asks?.[0], mine = active().slice(0, 2).some(m => m.id === me.member_id)
    el.hidden = !r || !mine
    if (el.hidden) { put(el, ''); return }
    if (askSeen !== r.id) { askSeen = r.id; vibb() }
    const more = S.asks.length - 1
    put(el, `<span class="askt"><b>${esc(r.name)}</b><small>${r.back ? r.here ? 'vill byta telefon, men är inne på en annan nu' : 'vill komma tillbaka på en ny telefon' : 'vill gå med i laget'}${more ? ` (${more} till väntar)` : ''}</small></span>
      <button class="sec" data-join="0" data-r="${r.id}" aria-label="Nej till ${esc(r.name)}">Nej</button><button class="pri" data-join="1" data-r="${r.id}" aria-label="Släpp in ${esc(r.name)}">Släpp in</button>`)
  }
  $('ask').onclick = async e => {
    const b = e.target.closest('[data-join]'); if (!b || askBusy) return
    askBusy = true
    const ok = b.dataset.join === '1', id = b.dataset.r, who = S.asks.find(x => x.id === id)?.name
    try { await call('answer_join', { p_request: id, p_ok: ok }); S.asks = S.asks.filter(x => x.id !== id); if (ok) toast(`${who} är med i laget`) } catch {}
    askBusy = false
    await loadMembers(); if (!moved) drawHeader()
  }

  // --- Lämna skutan: kaptenen går i land och styrman tar rodret direkt ---
  function drawShip() {
    const el = $('ship'); if (!el) return
    const mine = S.members.find(m => m.id === me.member_id), cap = captainId(), away = S.members.find(m => m.ashore && m.id !== me.member_id)
    let h = ''
    // Den som är i land ska kunna ta tillbaka rodret utan att leta i lagpanelen
    put($('ashore'), mine?.ashore ? `<div class="card shipcard"><p><b>⚓ Du har gått i land.</b></p><button class="pri" data-act="aboard">🧭 Ta tillbaka rodret</button></div>` : '')
    if (mine?.ashore) h = `<div class="card shipcard"><p><b>⚓ Du har gått i land.</b> ${cap && cap !== me.member_id ? `${esc(nameOf(cap))} har rodret medan du är borta.` : ''}</p>
        <button class="pri" data-act="aboard">🧭 Ta tillbaka rodret</button></div>`
    else {
      if (away) h += `<p class="shipnote">⚓ ${esc(away.name)} har gått i land. ${cap === me.member_id ? 'Du' : esc(nameOf(cap))} har rodret.</p>`
      if (cap === me.member_id && S.members.length > 1) h += `<div class="shiprow"><button class="link" data-act="ashore">⚓ Lämna skutan</button><span class="mut">om du går ifrån bordet en stund</span></div>`
    }
    if (el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h }
  }

  // --- Laget på en rad: flagga, namn och en prick per person som blir en bock när personen är klar ---
  // Fler än fem prickar får inte plats bredvid lagnamnet, då visas bara antalet
  function drawBar() {
    if (!S.team || !$('barb')) return
    const q = current()?.status === 'open' ? focusQ() : null, done = q && !isIdle(q) ? doneIds(q) : []
    put($('barb'), `${flagSVG(S.team.flag, S.team.name, 'fsmall')}<span class="bn"><b>${esc(S.team.name)}</b>${captainId() === me.member_id ? '<small>Du är kapten</small>' : ''}</span>
      ${S.members.length > 5 ? `<span class="dsum">${done.length ? `✓ ${done.length} av ${S.members.length}` : `${S.members.length} pers`}</span>` : `<span class="dots">${S.members.map(m => `<i class="${done.includes(m.id) ? 'ok' : ''}${isOn(m) ? '' : ' off'}" title="${esc(m.name)}">${done.includes(m.id) ? '✓' : esc([...m.name.trim()][0]?.toUpperCase() || '?')}</i>`).join('')}</span>`}${S.members.length < S.max ? `<span class="inv" title="Visa lagets QR-kod">${QRICON}</span>` : ''}`)
  }
  // Vilka som är klara med en fråga: har godkänt, eller har röstat
  const doneIds = q => isBetting(q) ? betsOf(q).map(v => v.member_id) : q.kind === 'mc' || isSld(q) || isPin(q) ? S.votes.filter(v => v.question_id === q.id).map(v => v.member_id) : S.answers[q.id]?.approved_by || []
  const names = ids => { const a = ids.map(id => id === me.member_id ? 'dig' : esc(nameOf(id))); return a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} och ${a.at(-1)}` }
  // "Väntar på Ali och Simone": vilka som är kvar säger mer än hur många som är klara
  function waitText(ids, verb = 'godkänt') {
    const left = active().map(m => m.id).filter(id => !ids.includes(id)), others = left.filter(id => id !== me.member_id), mine = !left.includes(me.member_id)
    if (!left.length) return ''
    if (!others.length) return active().length > 1 ? 'Alla andra är klara, bara du kvar!' : ''
    return `${mine ? `✓ Du har ${verb}. Väntar på` : 'Väntar också på'} ${names(others)}.`
  }

  // --- Lagets flagga: kaptenen gör den, resten av laget ser den växa fram ---
  // Kaptenen kan hissa flaggan när den är klar. Då låses den och laget syns som redo på storbilden.
  let flagT = null, flagPending = false
  const started = () => S.rounds.some(r => r.status !== 'draft')
  const flagLocked = () => (started() && !S.team?.flag_open) || !!S.team?.flag_ready
  function drawFlag() {
    const el = $('flagbox'); if (!el || !S.team) return
    const isCap = captainId() === me.member_id, locked = flagLocked(), hoisted = !!S.team.flag_ready
    const key = `${isCap}:${locked}:${hoisted}:${started()}`
    // Quizet har börjat: flaggan syns i rubriken, inget mer behövs här
    if (locked && !(hoisted && !started())) { el.innerHTML = ''; el.dataset.k = key; return }
    const f = flagOf(S.team.flag, S.team.name)
    if (hoisted) {
      if (el.dataset.k !== key) {
        el.dataset.k = key
        el.innerHTML = `<div class="card flagcard hoisted"><div class="flagbig">${flagSVG(S.team.flag, S.team.name, 'fbig wave')}</div>
          <p><b>🏴‍☠️ Flaggan är hissad. Laget är redo!</b></p>
          <p class="mut">${isCap ? 'Vill ni ändra något? Be värdarna låsa upp flaggan.' : 'Nu väntar vi på att värdarna sätter igång.'}</p></div>`
      }
      return
    }
    const dup = S.team.flag && (S.others || []).find(t => sameFlag(flagOf(t.flag, t.name), f))
    if (!isCap) {
      el.dataset.k = key
      el.innerHTML = `<div class="card flagcard"><div class="flagbig">${flagSVG(S.team.flag, S.team.name, 'fbig')}</div>
        <p class="mut">${S.team.flag ? 'Lagets flagga.' : 'Ingen flagga än.'} Kaptenen ${esc(nameOf(captainId()))} ${S.team.flag ? 'kan ändra den' : 'gör lagets flagga'} och hissar den när ni är redo.</p></div>`
      return
    }
    const open = el.querySelector('details')?.open ?? !S.team.flag
    if (el.dataset.k !== key || !el.querySelector('.flagedit')) {
      el.dataset.k = key
      const colors = k => `<div class="swatches" data-k="${k}">${FLAG_COLORS.map(c => `<button class="sw" data-act="flag" data-k="${k}" data-v="${c}" style="--c:${c}" aria-label="Färg ${c}"></button>`).join('')}
        <label class="sw pick" title="Välj vilken färg som helst"><input type="color" data-fin="${k}" aria-label="Välj egen färg"><span>🎨</span></label></div>`
      el.innerHTML = `<details class="card flagcard"${open ? ' open' : ''}><summary><b>🏴 Lagets flagga</b> <span class="mut">Du är kapten och gör flaggan</span></summary>
        <div class="flagedit"><div class="flagbig fsticky" id="fprev"></div>
          <label>Färg 1</label>${colors('c1')}
          <label>Färg 2</label>${colors('c2')}
          <label>Mönster</label><div class="fpats"></div>
          <div class="fmode seg" hidden><button data-act="flag" data-k="m" data-v="one">Ett motiv</button><button data-act="flag" data-k="m" data-v="tile">Mönster</button></div>
          <div class="fslide" hidden><label class="fsl"></label><input type="range" min="0" max="100" step="1" data-fin="s"></div>
          <label>Symbol</label>
          <div class="femojis"><button class="emo" data-act="flag" data-k="e" data-v="" aria-label="Ingen symbol">∅</button></div>
          ${FLAG_EMOJI_GROUPS.map(([n, l]) => `<p class="egrp">${esc(n)}</p><div class="femojis">${l.map(x => `<button class="emo" data-act="flag" data-k="e" data-v="${x}" aria-label="${x}">${x}</button>`).join('')}</div>`).join('')}
          <div class="fesym"><label>Symbolens storlek</label><input type="range" min="0" max="100" step="1" data-fin="es">
            <label>Ring bakom symbolen</label><div class="seg fring"><button data-act="flag" data-k="r" data-v="">Ingen</button><button data-act="flag" data-k="r" data-v="l">Ljus</button><button data-act="flag" data-k="r" data-v="d">Mörk</button></div></div>
          <p class="fdup msg" hidden></p>
          <button class="pri" data-act="hoist">🏴‍☠️ Hissa flaggan, vi är redo!</button>
          <p class="mut small">Flaggan syns direkt för laget. När du hissar den låses den och flyger in på storbilden. Annars låses den när första rundan öppnas.</p></div></details>`
    }
    const pi = patternInfo(f.p)
    el.querySelector('#fprev').innerHTML = flagSVG(f, S.team.name, 'fbig')
    el.querySelector('.fpats').innerHTML = FLAG_PATTERNS.map(([v, l, t, d]) => `<button class="fpat${f.p === v ? ' on' : ''}" data-act="flag" data-k="p" data-v="${v}" aria-label="${l}" title="${l}">${flagSVG({ ...f, p: v, e: '', s: f.p === v ? f.s : d, m: f.m }, '', 'fmini')}</button>`).join('')
    el.querySelectorAll('.sw[data-act]').forEach(b => b.classList.toggle('on', f[b.dataset.k] === b.dataset.v))
    // Egen färg: färghjulet visar den valda färgen och är markerat när färgen inte finns bland snabbfärgerna
    el.querySelectorAll('.sw.pick').forEach(l => {
      const inp = l.querySelector('input'), k = inp.dataset.fin, own = !FLAG_COLORS.includes(f[k])
      if (document.activeElement !== inp) inp.value = f[k]
      l.classList.toggle('on', own); l.style.setProperty('--c', own ? f[k] : 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)')
    })
    el.querySelectorAll('.emo').forEach(b => b.classList.toggle('on', f.e === b.dataset.v))
    const mode = el.querySelector('.fmode'); mode.hidden = !pi[2]
    mode.querySelectorAll('button').forEach(b => b.classList.toggle('on', f.m === b.dataset.v))
    const sl = el.querySelector('.fslide'), rng = sl.querySelector('input'); sl.hidden = !pi[4]
    sl.querySelector('.fsl').textContent = f.m === 'tile' ? 'Mönstrets storlek' : pi[4]
    if (document.activeElement !== rng) rng.value = f.s
    const es = el.querySelector('.fesym'); es.hidden = !f.e
    const er = es.querySelector('input'); if (document.activeElement !== er) er.value = f.es
    es.querySelectorAll('.fring button').forEach(b => b.classList.toggle('on', f.r === b.dataset.v))
    const d = el.querySelector('.fdup'); d.hidden = !dup; d.style.display = dup ? '' : 'none'
    if (dup) d.textContent = `Laget ${dup.name} har redan precis den här flaggan. Ändra gärna lite, till exempel en färg eller symbolen.`
  }
  function setFlag(k, v) {
    if (flagLocked() || captainId() !== me.member_id) return
    const cur = flagOf(S.team.flag, S.team.name)
    S.team.flag = { ...cur, [k]: v }
    // Nytt mönster: börja på mönstrets egen standardstorlek
    if (k === 'p' && v !== cur.p) S.team.flag.s = patternInfo(v)[3]
    if (k === 'm' && v !== cur.m) S.team.flag.s = v === 'tile' ? 35 : patternInfo(cur.p)[3]
    flagPending = true
    $('tflag').innerHTML = flagSVG(S.team.flag, S.team.name, 'fsmall'); drawFlag()
    clearTimeout(flagT)
    flagT = setTimeout(saveFlag, 300)
  }
  async function saveFlag() {
    clearTimeout(flagT); flagT = null
    try { await call('set_flag', { p_team: me.team_id, p_flag: S.team.flag }) } catch {}
    flagPending = false
  }
  async function hoistFlag(b) {
    if (flagLocked() || captainId() !== me.member_id) return
    b.disabled = true
    clearTimeout(flagT); flagT = null
    try {
      await call('raise_flag', { p_team: me.team_id, p_flag: flagOf(S.team.flag, S.team.name) })
      S.team.flag = flagOf(S.team.flag, S.team.name); S.team.flag_ready = new Date().toISOString(); S.team.flag_open = false
      toast('Flaggan är hissad! Titta på storbilden 🏴‍☠️')
    } catch { b.disabled = false }
    flagPending = false
    drawHeader()
  }
  // Färghjulet och reglagen
  app.addEventListener('input', e => {
    const k = e.target.dataset?.fin; if (!k) return
    setFlag(k, k === 's' || k === 'es' ? Number(e.target.value) : e.target.value.toLowerCase())
  })

  // --- Rita rundan ---
  function drawPlay() {
    const r = current()
    const key = r ? `${r.id}:${r.status}:${S.questions.map(q => q.id).join()}` : 'none'
    setGame(!!r)
    if (key !== S.built) {
      S.built = key
      if (!r) {
        $('kick').textContent = 'Ni är med!'
        $('play').innerHTML = `<p class="mut">Väntar på att värdarna öppnar första rundan.</p>`
      } else if (r.status === 'open') {
        $('kick').textContent = `${r.name || r.title} är öppen`
        S.focus = null; S.want = null
        $('play').innerHTML = S.questions.map(buildCard).join('') + '<div id="more"></div>'
        setFocus((slideQ() || S.questions.find(q => !S.answers[q.id]?.locked_at) || S.questions[0])?.id)
      } else {
        $('kick').textContent = `${r.name || r.title} är stängd`
        $('play').innerHTML = '<div id="summary"></div>'; S.panel = null
      }
    }
    updateAll()
  }

  const buildCard = q => cardHTML(q, stripNo(q.label), q.nr)

  // --- En fråga i taget ---
  // Frågan i fokus visas stort. Har rundan fler frågor ligger de som rader under, och går att trycka fram.
  const focusQ = () => S.questions.find(q => q.id === S.focus)
  // Frågan som storbilden visar just nu, om den finns i den öppna rundan
  function slideQ() {
    const d = S.display, ref = d?.mode === 'slide' ? d.slide?.ref : null, r = current()
    return ref?.q && r?.status === 'open' ? S.questions.find(x => ref.n ? x.nr === ref.n : r.position === ref.r && x.position === ref.q) : null
  }
  const writing = () => !!document.activeElement?.matches?.('#play input') && !!document.activeElement.value.trim()
  function setFocus(id) {
    if (!id) return
    const fresh = S.focus !== id
    S.focus = id; if (S.want === id) S.want = null
    showFocus()
    if (fresh) scrollTo(0, 0)
  }
  function showFocus() {
    document.querySelectorAll('#play>.card').forEach(c => { c.hidden = c.id !== `c-${S.focus}`; c.classList.toggle('focus', !c.hidden) })
    $('play').classList.toggle('solo', S.questions.length < 2)
  }
  function drawMore() {
    if (S.want && !S.questions.some(q => q.id === S.want)) S.want = null
    const w = S.questions.find(q => q.id === S.want), nb = $('newq')
    nb.hidden = !w; if (w) { nb.dataset.f = w.id; nb.textContent = `Fråga ${w.nr} är uppe nu. Gå dit` }
    const state = q => isIdle(q) ? 'På scenen' : isBetting(q) ? 'Satsa poäng' : S.answers[q.id]?.locked_at ? '✓ Låst' : isBuzz(q) && q.layout.buzz.mode !== 'write' ? '⚡ Spaken'
      : hasAnswer(q) ? 'Påbörjad' : 'Inget svar än'
    put($('more'), S.questions.length < 2 ? '' : `<h2>Fler frågor i rundan</h2>${S.questions.filter(q => q.id !== S.focus).map(q => `<button class="qrow" data-f="${q.id}">
      <b>${q.nr}</b><span>${waits(q) === 'q' ? 'Frågan kommer strax' : esc(stripNo(q.label))}<small>${state(q)}</small></span></button>`).join('')}`)
  }
  const hasAnswer = q => q.kind === 'mc' ? S.votes.some(v => v.question_id === q.id) : isSld(q) || isPin(q) ? S.props.some(p => p.question_id === q.id) : (S.answers[q.id]?.vals || []).some(v => String(v).trim())
  app.addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { setFocus(b.dataset.f); updateAll() } })

  // Reaktionerna får bara vara framme när de inte är i vägen: mellan frågorna, när svaret är låst eller när alla har röstat
  function reactOk() {
    const r = current(), q = r?.status === 'open' ? focusQ() : null
    if (pollNow() && S.poll.st?.open) return false   // här svarar var och en
    if (!r) return true
    if (!q || isIdle(q) || S.answers[q.id]?.locked_at && !isBuzz(q)) return true
    if (isBetting(q)) return false
    if (isBuzz(q)) { const B = buzzInfo(S.buzz, q.id); return !!B.right || B.queue.some(x => x.team_id === me.team_id) }
    if (q.kind === 'mc') { const x = mcResult(q); return !!x.ans && !x.open && active().every(m => x.vs.some(v => v.member_id === m.id)) }
    return false
  }
  // Livefrågan: när värdarna skickar den (eller tar tillbaka den) byts just det kortet ut, så att den som
  // skriver på en annan fråga i rundan inte störs. Ändras bara texten byts bara rubriken.
  function liveCard(q) {
    const card = $(`c-${q.id}`); if (!q.live || !card) return
    if (card.classList.contains('livewait') === isIdle(q) && (isIdle(q) || !!card.querySelector('.opts') === (q.kind === 'mc'))) {
      const el = card.querySelector('.ql'); if (el.textContent !== stripNo(q.label)) el.textContent = stripNo(q.label)
      return
    }
    card.outerHTML = buildCard(q); showFocus()
    if (!isIdle(q)) { $(`c-${q.id}`).classList.add('livenew'); vibb(); if (S.focus !== q.id) S.want = q.id }
  }

  // Satsa: när värdarna visar frågan byts kortet med insatserna ut mot själva frågan
  function betCard(q) {
    const card = $(`c-${q.id}`); if (!q.bet || !card || card.classList.contains('betwait') === isBetting(q)) return
    card.outerHTML = buildCard(q); showFocus()
    if (!isBetting(q)) { $(`c-${q.id}`).classList.add('livenew'); vibb(); if (S.focus !== q.id && q === slideQ()) S.want = q.id }
  }
  const betsOf = q => (S.bets || []).filter(v => v.question_id === q.id)
  const stakeOf = q => (S.stakes || []).find(x => x.question_id === q.id && x.locked_at)
  function updateBet(q, st, bt, isCap) {
    const vs = betsOf(q), mine = vs.find(v => v.member_id === me.member_id)?.stake, lock = stakeOf(q), t = betTally(vs, captainId(), active()[1]?.id), p = n => n ? `${n} p` : 'avstå'
    put($(`o-${q.id}`), betPickHTML(q, { votes: vs, mine, locked: lock?.stake, lead: lock ? null : t.stake, nameOf }))
    if (lock) {
      put(st, `<span class="lockd">✓ ${lock.stake ? `Insatsen är låst på ${lock.stake} p` : 'Ni avstår'} (${esc(lock.reason)})</span>Frågan kommer strax.`)
      put(bt, isCap ? `<button class="undo" data-act="betopen" data-q="${q.id}">Lås upp</button>` : ''); return
    }
    if (t.stake == null) { put(st, EMPTY_BET); put(bt, ''); return }
    const how = t.tied.length ? `Det står lika. ${t.by === captainId() ? `Kaptenens röst avgör. ` : `Kaptenen ${esc(nameOf(captainId()))} kan avgöra. `}` : ''
    put(st, `<span class="lockd">Lagets insats just nu: ${p(t.stake)}</span>${how}${waitText(vs.map(v => v.member_id), 'satsat')}`)
    put(bt, isCap && mine != null ? `<button class="veto" data-act="betveto" data-q="${q.id}" data-n="${mine}">Veto: ${mine ? `lås på ${mine} p` : 'vi avstår'}</button>` : '')
  }

  // När flera kan vara rätt trycker man ofta flera gånger på raken. Den egna markeringen här gäller därför tills
  // databasen har kommit ikapp, annars kan ett gammalt svar som kommer fram sent ta bort det senaste trycket.
  const ballots = {}   // fråga -> { want: [val], busy, t }
  const mineOn = q => ballots[q.id]?.want
  function votesOf(q) {
    const vs = S.votes.filter(v => v.question_id === q.id), own = mineOn(q)
    if (!own) return vs
    const was = vs.find(v => v.member_id === me.member_id), rest = vs.filter(v => v !== was)
    return own.length ? [...rest, { question_id: q.id, member_id: me.member_id, choice: JSON.stringify(own), voted_at: was?.voted_at || new Date().toISOString() }] : rest
  }
  const myPicks = q => mineOn(q) || ballot(S.votes.find(v => v.question_id === q.id && v.member_id === me.member_id)?.choice ?? '[]')
  async function toggleVote(q, o) {
    const now = myPicks(q), max = q.layout.mc.pick, on = now.includes(o)
    if (!on && max > 1 && now.length >= max) return toast(`Välj ${max}. Ta bort ett val först.`)
    const want = on ? now.filter(x => x !== o) : max === 1 ? [o] : [...now, o], b = ballots[q.id] ??= {}
    b.want = want; clearTimeout(b.t); updateAll()
    if (b.busy) return   // den som skickar tar med det senaste
    b.busy = true
    try {
      for (let sent; sent !== b.want;) { sent = b.want; await call('cast_votes', { p_question: q.id, p_choices: sent }) }
      b.busy = false
      const done = b.want
      b.t = setTimeout(async () => { await loadPlay().catch(() => {}); if (!b.busy && b.want === done) delete ballots[q.id]; updateAll() }, 2500)
    } catch { delete ballots[q.id]; await loadPlay(); updateAll() }
  }

  // Räkna ut lagets flervalssvar på samma sätt som databasen gör när rundan stängs
  function mcResult(q) {
    const vs = votesOf(q)
    if (isMulti(q)) { const x = multiTally(q, vs, captainId(), active()[1]?.id); return { ...x, ans: x.ans.length ? x.ans : null, vs } }
    const c = {}
    vs.forEach(v => { c[v.choice] ??= { n: 0, first: v.voted_at }; c[v.choice].n++; if (v.voted_at < c[v.choice].first) c[v.choice].first = v.voted_at })
    const max = Math.max(0, ...Object.values(c).map(x => x.n))
    const tied = Object.keys(c).filter(o => c[o].n === max && max > 0).sort((a, b) => c[a].first < c[b].first ? -1 : 1)
    const pick = S.answers[q.id]?.captain_pick
    if (!tied.length) return { ans: null, vs }
    if (tied.length === 1) return { ans: tied[0], how: 'majoritet', vs }
    if (tied.includes(pick)) return { ans: pick, how: 'kaptenen valde', tied, vs }
    return { ans: tied[0], how: 'valdes först', tied, vs, open: true }
  }

  // Presentationen: samma bild som på storbilden. Har slajden bara frågan i text visas den inte,
  // för då står allt redan på kortet. Bilder, video och egna texter visas.
  const player = createPlayer({ still: true })
  const stepNow = () => stepOf(S.display?.slide, S.display?.media)
  // Snurrhjulet: mobilen visar temat först när hjulet har stannat på storbilden. Medan en fråga är öppen får den vara i fred.
  const spinLeft = spinWatch()
  let spinT = null, spinTold = ''
  function drawWheel(el, d) {
    const w = wheelOf(d.slide), left = spinLeft(d.slide, d.media), sp = d.media?.spin
    clearTimeout(spinT); if (left > 0) spinT = setTimeout(updateAll, left + 50)
    const html = wheelCard(w, left === 0 ? sp : null)
    if (left === 0 && spinTold === `wait${d.slide.id}`) vibb()
    spinTold = left === 0 ? '' : `wait${d.slide.id}`
    $('pic').hidden = true
    if (el.dataset.k !== html) { el.dataset.k = html; el.dataset.id = ''; el.innerHTML = html; player.reset() }
  }
  // Åsikter (src/poll.js): var och en svarar för sig. Kortet ligger överst även när en fråga är öppen, men skjuter aldrig undan den som skriver.
  let pollNr = 0
  const pollMe = {}   // det jag har valt och skickat, bara på den här telefonen
  async function loadPoll(id) { const nr = ++pollNr, st = await fetchPoll(S.team.quiz_id, id); if (st !== undefined && nr === pollNr) S.poll = { id, st } }
  const pollNow = () => { const d = S.display; return d?.mode === 'slide' && S.poll?.id === d.slide?.id ? pollOf(d.slide) : null }
  function drawPoll(el, id) {
    const p = pollNow(), html = p ? pollCard(p, S.poll.st, pollMe[id]) : ''
    $('pic').hidden = true
    if (el.dataset.k === html || (writing() && !el.querySelector('.ascard'))) return
    const was = $('wish'), text = el.dataset.id === `poll:${id}` ? was?.value : '', typing = was && was === document.activeElement
    const fresh = html && el.dataset.id !== `poll:${id}`
    if (fresh) { vibb(); player.reset() }
    el.dataset.k = html; el.dataset.id = `poll:${id}`; el.innerHTML = html
    // Före första rundan ligger QR-koden och flaggan ovanför, så ta fram kortet. Under en öppen runda får sidan ligga still.
    if (fresh && current()?.status !== 'open') el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    if ($('wish')) { $('wish').value = text || ''; if (typing) $('wish').focus() }
  }
  async function sendPoll(fn, args) {
    const id = S.poll?.id, my = pollMe[id] ??= {}; if (!id || my.busy) return false
    my.busy = true; updateAll()
    let ok = false
    try { const st = await call(fn, { p_quiz: S.team.quiz_id, p_slide: id, ...args }); pollNr++; if (S.poll?.id === id) S.poll.st = st; vibb(); ok = true } catch { await loadPoll(id).catch(() => {}) }
    my.busy = false; return ok
  }
  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-alt], [data-vote]'), my = pollMe[S.poll?.id] ??= {}; if (!b) return
    if (b.dataset.alt) { my.pick = b.dataset.alt; updateAll(); return }
    if (my.pick) { await sendPoll('poll_vote', { p_choice: my.pick }); updateAll() }
  })
  app.addEventListener('submit', async e => {
    if (!e.target.matches('[data-wish]')) return
    e.preventDefault()
    const el = $('wish'), t = el.value.trim().replace(/\s+/g, ' '), my = pollMe[S.poll?.id] ??= {}; if (!t || my.busy) return
    if (await sendPoll('poll_wish', { p_text: t })) { (my.sent ??= []).push(t); if ($('wish')) $('wish').value = '' }
    updateAll()
  })
  function drawSlide() {
    const d = S.display, el = $('slide'); if (!el) return
    if (d?.mode === 'slide' && pollOf(d.slide)) { clearTimeout(spinT); spinTold = ''; spinLeft(null); return drawPoll(el, d.slide.id) }
    if (d?.mode === 'slide' && wheelOf(d.slide) && current()?.status !== 'open') return drawWheel(el, d)
    clearTimeout(spinT); spinTold = ''
    if (d?.mode !== 'slide' || !wheelOf(d.slide)) spinLeft(null)
    const r = current(), open = r?.status === 'open', q = slideQ(), isQ = d?.slide?.kind === 'question'
    const can = d?.mode === 'slide' && d.slide && (!r || (isQ || open ? slideExtra(d.slide) && (open ? !isQ || q?.id === S.focus : false) : true))
    // Knappen syns bara när det finns en bild att tända eller släcka. Före quizet finns ingen lagrad, då visas bilden alltid.
    const pic = $('pic'), show = can && !(picOff && document.body.classList.contains('game'))
    pic.hidden = !can; pic.classList.toggle('off', picOff); pic.setAttribute('aria-label', picOff ? 'Tänd storbildens bild på min telefon' : 'Släck storbildens bild på min telefon')
    const key = show ? JSON.stringify(d.slide) : ''
    if (el.dataset.k !== key) {
      el.dataset.k = key
      if (!key) { el.innerHTML = ''; el.dataset.id = ''; player.reset() }
      else {
        if (!el.querySelector('.mslide')) el.innerHTML = '<div class="mslide"></div><p class="vnote" hidden>Videon spelas på storbilden</p>'
        showSlideIn(el.querySelector('.mslide'), d.slide, { animate: el.dataset.id !== d.slide.id, simple: true })
        el.dataset.id = d.slide.id
      }
    }
    // Animationerna följer storbilden, så att inget syns i mobilen innan det har visats där
    if (key) {
      el.querySelector('.vnote').hidden = !(d.slide.items || []).some(it => it.type === 'video' && seen(d.slide, it, stepNow()))
      const sq = d.slide.q ? null : (() => { const ref = d.slide.ref; return ref?.n && S.questions.find(x => x.nr === ref.n) })()
      if (sq && isTrap(sq) && S.trap) fillTrap(el, trapOf(sq))
      player.show(el.querySelector('.stage:not(.leaving)'), d.slide, stepNow())
    }
  }
  // Kommer frågan eller alternativen fram i ett senare delmoment väntar kortet också. Har laget redan svarat döljs inget.
  const waits = q => {
    const d = S.display; if (!q || q !== slideQ() || isIdle(q) || isBetting(q) || hasAnswer(q) || S.answers[q.id]?.locked_at) return ''
    return !bindSeen(d.slide, 'label', stepNow()) ? 'q' : (q.kind === 'mc' || isPair(q)) && !bindSeen(d.slide, 'options', stepNow()) ? 'o' : ''
  }
  function hush(q) {
    const c = $(`c-${q.id}`), w = waits(q); if (!c) return
    if (c.classList.contains('hushq') && !w) vibb()   // nu är den framme
    c.classList.toggle('hushq', w === 'q'); c.classList.toggle('husho', w === 'o')
    let n = c.querySelector('.soon')
    if (!w) { n?.remove(); return }
    if (!n) { n = document.createElement('p'); n.className = 'soon'; (c.querySelector('.ql') || c).after(n) }
    const t = w === 'q' ? 'Frågan kommer strax. Titta på storbilden!' : 'Alternativen kommer strax'
    if (n.textContent !== t) n.textContent = t
  }
  // Byter storbilden fråga följer mobilen med. Skriver man just då får man en knapp i stället, så att inget rycks undan.
  function followSlide() {
    const q = slideQ(), id = q ? `${d0()}:${q.id}` : ''
    if (S.lastSlideQ === id) return
    S.lastSlideQ = id
    if (!q || q.id === S.focus) { S.want = null; return }
    if (writing() || dragging || sldDrag || pairBusy()) S.want = q.id; else setFocus(q.id)
  }
  const d0 = () => S.display?.slide?.id

  // En ny ledtråd: mobilen vibrerar om laget fortfarande har något att bestämma
  const stepSeen = {}
  function drawTrap(q) {
    const el = $(`tp-${q.id}`), v = trapOf(q); if (!el || !S.trap) return
    put(el, trapCard(v, (S.others?.length || 0) + 1))
    if (stepSeen[q.id] != null && v.step > stepSeen[q.id] && !S.answers[q.id]?.locked_at) vibb()
    stepSeen[q.id] = v.step
  }

  function updateAll() {
    if (moved) return
    const r = current()
    if (r?.status === 'open') { followSlide(); flood('') }
    drawSlide()
    if (r?.status === 'open') { S.questions.forEach(q => { liveCard(q); betCard(q); updateCard(q); hush(q) }); drawMore() }
    else if (r) drawClosed(r)
    drawBar()
    S.rx?.set(S.reactOn && reactOk())
  }

  // --- När rundan är stängd: lagets svar, avslöjandet, ställningen och prispallen ---
  const nth = n => `${n}:${n < 3 ? 'a' : 'e'}`
  function drawClosed(r) {
    const el = $('summary'); if (!el) return
    const d = S.display, mode = d?.mode
    let top = '', color = '', key = mode || '', list = 'fold'   // list: lagets svar syns direkt ('open') eller ihopfällda ('fold')
    if (mode === 'scores') {
      const rows = d.rows || [], mine = rows.find(x => x.team_id === me.team_id), pt = x => Number(x.points)
      const place = x => 1 + rows.filter(y => pt(y) > pt(x)).length, max = Math.max(1, ...rows.map(pt))
      const up = mine && rows.filter(x => pt(x) > pt(mine)).sort((a, b) => pt(a) - pt(b))[0], tie = mine && rows.some(x => x !== mine && pt(x) === pt(mine))
      const gap = up ? pt(up) - pt(mine) : 0
      top = `<section class="rev">${mine ? `<p class="mut">Just nu ligger ni</p><p class="big">${nth(place(mine))}</p>
        <p class="say2">${up ? `${fx(gap)} poäng upp till ${esc(up.team)}` : tie ? 'Delad ledning!' : 'Ni leder!'}</p>` : '<h2>Ställningen</h2>'}
        <ol class="rows">${rows.map(x => `<li class="${x === mine ? 'us' : ''}"><i style="width:${Math.max(0, pt(x) / max * 100)}%"></i><span>${place(x)}. ${esc(x.team)}</span><span>${fx(pt(x))} p</span></li>`).join('')}</ol></section>`
    } else if (mode === 'podium') {
      // Vänta tills storbilden har hunnit visa vinnaren, så att mobilen inte avslöjar något
      S.podAt ??= Date.now()
      const wait = S.podAt + 9000 - Date.now(), rows = d.rows || [], mine = rows.find(x => x.team_id === me.team_id)
      if (wait > 0 || !mine) {
        if (wait > 0) { clearTimeout(S.podT); S.podT = setTimeout(updateAll, wait + 50) }
        key += ':wait'; top = `<section class="rev"><h2>${mine ? 'Nu avgörs det!' : 'Tack för i kväll!'}</h2><p class="mut">Titta på storbilden.</p></section>`
      } else {
        const place = 1 + rows.filter(x => Number(x.points) > Number(mine.points)).length
        color = place <= 3 ? 'gold' : ''
        top = `<section class="rev">${place === 1 ? `<div class="mconf" aria-hidden="true">${Array.from({ length: 22 }, (_, k) => `<i style="left:${k * 37 % 100}%;background:${['#b0122e', '#fff', '#14794a', '#1d3fa8'][k % 4]};animation-delay:-${k * .61 % 3.4}s"></i>`).join('')}</div>` : ''}
          ${flagSVG(S.team.flag, S.team.name, 'fbig')}<p class="big">${nth(place)}</p>
          <p class="say">${place === 1 ? 'Ni vann!' : place === 2 ? 'Andra plats!' : place === 3 ? 'Tredje plats!' : 'Bra kämpat!'}</p>
          <p>${esc(S.team.name)}, ${fx(Number(mine.points))} poäng.<br>Tack för i kväll!</p></section>`
      }
    } else if (mode === 'reveal' && d.step) {
      // Para ihop: storbilden ritar de rätta linjerna en i taget. Facit och poängen kommer hit när alla är framme.
      // Trappan: ledtrådarna visas igen på storbilden, och svaret kommer sist.
      top = `<section class="rev calm">${d.layout?.trap ? '<h2>Vem vågade låsa först?</h2><p class="mut">Titta på storbilden, svaret kommer snart.</p>' : '<h2>Hur många fick ni rätt?</h2><p class="mut">Linjerna ritas upp på storbilden.</p>'}</section>`
    } else if (mode === 'reveal') {
      const q = findRevealed(S.questions, d), row = (d.rows || []).find(x => x.team === S.team.name)
      const max = fullPoints(d, row?.final), pts = row?.points == null ? null : Number(row.points)
      if (q && pts != null) {
        revealed[q.id] = { points: pts, max, stake: row.stake, final: row.final, marks: row.marks, d: { kind: d.kind, fields: d.fields, layout: d.layout, facit: d.facit, options: d.options } }
        try { localStorage.setItem(`avslojat-${me.team_id}`, JSON.stringify(revealed)) } catch {}
      }
      color = pts == null ? '' : pts >= max ? 'right' : pts > 0 ? 'half' : 'wrong'
      const say = pts == null ? 'Värdarna rättar fortfarande' : pts <= 0 ? 'Inte den här gången' : pts < max ? 'Delvis rätt'
        : isBrain(d) && pts >= max + brainBonus(d.layout) && brainBonus(d.layout) > 0 ? '🎉 Jackpot! Alla rätt' : isTrap(d) ? 'Rätt!' : 'Helt rätt!'
      const extra = d.bet ? betDelta(row?.stake, pts, max) : 0, sum = pts == null ? null : pts + extra
      key = `reveal:${q?.id || d.label}:${pts}:${(row?.marks || []).join()}`
      top = `<section class="rev"><p class="mut">${esc(q ? qlabel(q) : d.label)}</p>
        ${pts == null ? '' : `<p class="big">${sum > 0 ? '+' : ''}${fx(sum)}<small> p</small></p>`}<p class="say">${say}</p>${d.bet && pts != null ? `<p>${row.stake ? `Ni satsade ${row.stake} p.${extra ? '' : ' Halvt rätt, så insatsen är kvar.'}` : 'Ni avstod från att satsa.'}</p>` : ''}
        <div class="revans">${answerHTML(d, row?.final, pts, row?.marks)}</div></section>`
    } else if (['status', 'grading'].includes(mode) || (mode === 'slide' && d.slide?.kind === 'question')) {
      list = 'open'
      top = `<h2 class="pens">Pennorna ner!</h2><p class="mut">${mode === 'grading' ? 'Värdarna rättar. ' : ''}Det här svarade ni:</p>`
    } else if (mode === 'slide' && (wheelOf(d.slide) || pollOf(d.slide))) {
      top = ''   // kortet med hjulet eller åsikterna ligger redan överst (drawWheel, drawPoll)
    } else if (mode === 'slide' && d.media?.won) {
      top = wheelCard({ r: d.media.won.r }, d.media.won, true)
    } else {
      top = `<section class="rev calm"><h2>Snart fortsätter vi</h2><p class="mut">Titta på storbilden så länge.${S.reactOn ? ' Heja gärna, emojierna flyger upp där.' : ''}</p></section>`
    }
    if (mode !== 'podium') { S.podAt = null; clearTimeout(S.podT) }

    // Lagets svar. Senaste rundan först, sedan de tidigare frågorna med den nyaste överst.
    const asked = S.questions.filter(q => !isIdle(q))   // en livefråga som bara gav poäng har inget svar att visa
    const latest = asked.filter(q => q.round_id === r.id), older = asked.filter(q => q.round_id !== r.id).reverse()
    const fold = (name, title, html) => html ? `<details class="fold" data-n="${name}"${S.folds?.[name] ? ' open' : ''}><summary>${title}</summary>${html}</details>` : ''
    const a = latest.map(closedAnswer).join(''), b = older.map(closedAnswer).join('')
    if (!el.firstChild) el.innerHTML = '<div id="ptop"></div><div id="plist"></div>'
    // Rita bara om panelen när den är ny, så att animationen inte spelas om i onödan
    put($('ptop'), top)
    put($('plist'), list === 'open' ? a + fold('old', 'Tidigare frågor', b) : fold('all', 'Lagets svar hittills', a + b))
    flood(color)
    if (S.panel !== key) { S.panel = key; scrollTo(0, 0); if (color) vibb() }
  }
  // Kom ihåg vilka listor som är öppna när sidan ritas om
  app.addEventListener('toggle', e => { const n = e.target.dataset?.n; if (n) (S.folds ??= {})[n] = e.target.open }, true)

  function closedAnswer(q) {
    let txt = 'Blankt', pics = ''
    if (isBuzz(q) && q.layout.buzz.mode !== 'write') {
      const B = buzzInfo(S.buzz, q.id), m = B.queue.find(x => x.team_id === me.team_id), i = B.queue.indexOf(m) + 1
      txt = m ? `⚡ Drog som ${nth(i)} (${fmtMs(m.ms)})${m.result === 'right' ? ' · Rätt!' : m.result === 'wrong' ? ' · Fel' : ''}` : 'Drog inte i spaken'
    }
    else if (isSld(q) || isPin(q)) { const v = sldFinal(q); if (v != null) txt = isPin(q) ? '📍 Nålen är satt' : sldFmt(q.layout, v[0]) }
    else if (q.kind === 'text') { const v = S.answers[q.id]?.vals || []; if (v.some(x => x.trim())) txt = isTrap(q) && S.answers[q.id].trap_step ? `${v[0]} · låst på ${trapFull(q, [0, S.answers[q.id].trap_step])} p` : q.layout ? linesTxt(q.layout, v, ' · ') : q.fields.map((f, k) => `${f}: ${v[k] || '–'}`).join(' · ') }
    else { const res = mcResult(q), a = S.answers[q.id], v = a?.locked_at ? isMulti(q) ? a.vals : a.vals?.[0] : res.ans; if (v?.length) { txt = listTxt(v); if (hasPics(q)) pics = chipsHTML(q, [v].flat()) } }
    const rv = revealed[q.id]
    const cls = !rv ? '' : rv.points >= rv.max ? ' c-right' : rv.points > 0 ? ' c-half' : ' c-wrong'
    return `<div class="card${cls}"><div class="ql">${esc(qlabel(q))}</div>${rv?.d ? answerHTML(rv.d, rv.final, rv.points, rv.marks, true) : pics || `<div>${esc(txt)}</div>`}${q.bet?.shown ? `<div class="mut">${stakeTxt(stakeOf(q)?.stake)}</div>` : ''}${rv ? `<div class="cpts">${fx(rv.points + betDelta(rv.stake, rv.points, rv.max))} p</div>` : ''}</div>`
  }

  // Kaptenens veto låser direkt, men går att ångra i några sekunder
  const vetoAt = {}, UNDO = 6
  const undoLeft = q => vetoAt[q.id] ? Math.max(0, Math.ceil(UNDO - (Date.now() - vetoAt[q.id]) / 1000)) : 0
  const lockedRow = (q, st, bt, html) => {
    const n = undoLeft(q)
    put(st, `<span class="lockd">${html}</span>`)
    put(bt, n ? `<button class="undo" data-act="undo" data-q="${q.id}">Ångra (${n})</button>` : '')
  }
  const okBtn = (q, text, off) => `<button class="pri" data-act="ok" data-q="${q.id}"${off ? ' disabled' : ''}>${text}</button>`
  const vetoBtn = (q, text) => captainId() === me.member_id ? `<button class="veto" data-act="veto" data-q="${q.id}">${text}</button>` : ''

  function updateCard(q) {
    const st = $(`s-${q.id}`), bt = $(`b-${q.id}`)
    if (!st) return
    if (q.id === S.focus) drawBar()
    drawTimer(q)
    const isCap = captainId() === me.member_id
    if (isBetting(q)) { if ($(`c-${q.id}`).classList.contains('betwait')) updateBet(q, st, bt, isCap); return }
    if (q.bet && $(`bn-${q.id}`)) { const n = stakeOf(q)?.stake; put($(`bn-${q.id}`), n ? `Ni har satsat <b>${n} p</b>` : 'Ni avstod från att satsa') }
    const a = S.answers[q.id] || { vals: [], approved_by: [], locked_at: null }
    if (isBuzz(q)) {
      drawLever(q, a, isCap)
      if (q.layout.buzz.mode !== 'write') return   // Ropa ut: bara spaken
    }
    if (isBrain(q)) {
      const locked = !!a.locked_at, { vals, owners } = brainView(q), n = vals.filter(v => String(v).trim()).length, max = q.layout.brain.max
      $(`o-${q.id}`).innerHTML = brainListHTML(q, vals, owners, { me: me.member_id, nameOf, locked })
      const form = $(`c-${q.id}`).querySelector('.brainform'), full = !!max && n >= max
      form.hidden = locked
      $(`bb-${q.id}`).disabled = full
      $(`bi-${q.id}`).placeholder = full ? 'Listan är full' : 'Skriv ett förslag'
      $(`bc-${q.id}`).textContent = max ? `${n} av ${max} förslag${full ? ' · Fullt! Ta bort ett av dina för att kasta in ett nytt.' : ''}` : n ? `${n} ${n === 1 ? 'förslag' : 'förslag'}` : ''
      $(`bc-${q.id}`).classList.toggle('full', full)
      if (locked) { lockedRow(q, st, bt, `✓ Listan är låst med ${n} förslag (${esc(a.locked_reason)})`); return }
      if (!n) { put(st, EMPTY_BRAIN); put(bt, ''); return }
      const ok = a.approved_by || []
      put(st, waitText(ok, 'sagt att du är klar') || 'Listan låses när alla är klara.')
      put(bt, (ok.includes(me.member_id) ? '' : okBtn(q, 'Jag är klar')) + vetoBtn(q, 'Lås listan nu'))
      return
    }
    if (isSld(q) || isPin(q)) {
      const pin = isPin(q)
      const locked = !!a.locked_at, props = sldProps(q), mine = props.find(p => p.member_id === me.member_id)
      const vs = S.votes.filter(v => v.question_id === q.id)
      if (sldDrag !== q.id) $(`o-${q.id}`).innerHTML = (pin ? pinHTML : sldHTML)(q, props, { me: me.member_id, nameOf, colorOf, votes: vs, isCap, final: locked && a.vals?.length ? a.vals.map(Number) : null })
      if (locked) { lockedRow(q, st, bt, `✓ Låst: ${!a.vals?.length ? 'inget svar' : pin ? 'nålen är satt' : esc(sldFmt(q.layout, a.vals[0]))} (${esc(a.locked_reason)})`); return }
      const act = active(), need = Math.floor(act.length / 2) + 1, nl = props.filter(p => p.locked_at).length
      const voted = act.filter(m => vs.some(v => v.member_id === m.id)).length
      put(st, !props.length ? esc(pin ? EMPTY_PIN : EMPTY_SLD)
        : !nl ? 'Lås ett förslag så att laget kan rösta på det.'
        : voted >= act.length && act.length > 1 ? `<span class="msg">Ingen har majoritet. ${isCap ? 'Du är kapten och väljer med Välj.' : `Kaptenen ${esc(nameOf(captainId()))} väljer.`}</span>`
        : `${need} ${need === 1 ? 'röst' : 'röster'} låser lagets svar. ${voted} av ${act.length} har röstat.`)
      put(bt, !mine ? `<button class="pri" data-act="sadd" data-q="${q.id}">➕ Lägg ett förslag</button>`
        : !mine.locked_at ? `${pin ? '' : `<button class="sec" data-act="sstep" data-d="-1" data-q="${q.id}" aria-label="Minska">−</button><button class="sec" data-act="sstep" data-d="1" data-q="${q.id}" aria-label="Öka">+</button>`}
            <button class="pri" data-act="slock" data-q="${q.id}">🔒 Lås mitt förslag</button><button class="link" data-act="sdel" data-q="${q.id}">Ta bort</button>`
        : `<button class="link" data-act="sdel" data-q="${q.id}">Ta bort mitt förslag och lägg ett nytt</button>`)
      return
    }
    if (isPair(q)) {
      const locked = !!a.locked_at, board = boardOf(q), vals = pairCur(q), n = pairCount(vals), all = q.fields.length
      const pens = locked ? [] : Object.entries(pairPens[q.id] || {}).map(([m, p]) => ({ ...p, name: nameOf(m) || '' }))
      board.set({ vals, locked, ghosts: pens })
      if (locked) { lockedRow(q, st, bt, `✓ Linjerna är låsta (${esc(a.locked_reason)})`); return }
      const ok = a.approved_by || [], sel = board.sel, left = all - n ? ` (${all - n} saknar linje)` : ''
      put(st, sel ? sel.i != null ? `Tryck på en ny partner, eller <button class="sec small" data-act="pdel" data-q="${q.id}" data-i="${sel.i}">Ta bort linjen</button>` : 'Tryck nu på det som hör ihop på andra sidan.'
        : pens.length ? `${esc(pens[0].name)} drar en linje…`
        : n || a.updated_by ? `${a.updated_by ? `Senast ändrat av ${a.updated_by === me.member_id ? 'dig' : esc(nameOf(a.updated_by))}. ` : ''}${waitText(ok)}` : EMPTY_PAIR)
      put(bt, n ? (ok.includes(me.member_id) ? '' : okBtn(q, `Godkänn${left}`, !!pens.length)) + vetoBtn(q, 'Veto: lås linjerna nu') : okBtn(q, 'Godkänn', true))
      return
    }
    if (isOrd(q)) {
      const locked = !!a.locked_at, items = ordCur(q)
      if (dragging !== q.id) $(`o-${q.id}`).innerHTML = ordHTML(q, items, locked)
      if (locked) { lockedRow(q, st, bt, `✓ Ordningen är låst (${esc(a.locked_reason)})`); return }
      const ok = a.approved_by || []
      put(st, a.updated_by || ok.length ? `${a.updated_by ? `Senast flyttat av ${a.updated_by === me.member_id ? 'dig' : esc(nameOf(a.updated_by))}. ` : ''}${waitText(ok)}` : EMPTY_ORD)
      put(bt, (ok.includes(me.member_id) ? '' : okBtn(q, 'Godkänn ordningen')) + vetoBtn(q, 'Veto: lås ordningen nu'))
      return
    }
    if (isTrap(q)) drawTrap(q)
    if (q.kind === 'text') {
      const locked = !!a.locked_at, trap = isTrap(q) ? trapOf(q) : null, worth = trap && trapPts(trap.n, trap.step)
      if (locked && trap && a.trap_step < trap.step) delete vetoAt[q.id]   // en ny ledtråd har visats, då går det inte att ångra
      q.fields.forEach((f, k) => {
        const el = $(`f-${q.id}-${k}`)
        if (document.activeElement !== el && !pending[`${q.id}:${k}`]) el.value = a.vals?.[k] || ''
        el.disabled = locked || (trap && !trap.step)
      })
      const has = (a.vals || []).some(v => v.trim())
      if (locked) { lockedRow(q, st, bt, `✓ Svaret är låst${trap && a.trap_step ? ` på ${trapPts(trap.n, a.trap_step)} p` : ''} (${esc(a.locked_reason)})`); return }
      if (trap && !trap.step) { put(st, 'Ni kan svara när första ledtråden har visats.'); put(bt, ''); return }
      if (!has) { put(st, trap ? EMPTY_TRAP : EMPTY_TEXT); put(bt, ''); return }
      // Skriver någon just nu går det inte att godkänna än, för varje ny bokstav nollställer allas godkännande
      const pen = Object.entries(typing).find(([k]) => k.startsWith(`${q.id}:`))?.[1], ok = a.approved_by || []
      put(st, pen ? `${esc(nameOf(pen.m))} skriver…` : `${a.updated_by ? `Senast skrivet av ${a.updated_by === me.member_id ? 'dig' : esc(nameOf(a.updated_by))}. ` : ''}${waitText(ok)}`)
      put(bt, (ok.includes(me.member_id) ? '' : okBtn(q, trap ? `Godkänn för ${worth} p` : 'Godkänn svaret', !!pen)) + (pen ? '' : vetoBtn(q, trap ? `Veto: lås nu för ${worth} p` : 'Veto: lås svaret nu')))
      return
    }
    // Flerval
    if (a.locked_at) {   // tiden tog slut och lagets svar låstes
      drawOpts($(`o-${q.id}`), q, S.votes.filter(v => v.question_id === q.id), isMulti(q) ? a.vals || [] : a.vals?.[0], nameOf)
      $(`o-${q.id}`).classList.add('locked')
      put(st, `<span class="lockd">✓ Låst: ${a.vals?.[0] ? esc(listTxt(a.vals)) : 'blankt'} (${esc(a.locked_reason)})</span>`); put(bt, ''); return
    }
    $(`o-${q.id}`).classList.remove('locked')
    const res = mcResult(q)
    const mine = isMulti(q) ? myPicks(q) : res.vs.find(v => v.member_id === me.member_id)?.choice
    drawOpts($(`o-${q.id}`), q, res.vs, mine, nameOf)
    const cap = esc(nameOf(captainId()))
    if (!res.ans) { put(st, EMPTY_MC); put(bt, ''); return }
    const w = waitText(res.vs.map(v => v.member_id), 'röstat')
    if (isMulti(q)) {
      // Lika många för som emot: kaptenens markering gäller, så där behövs ingen extra knapp
      const who = res.lead === me.member_id ? 'dina markeringar' : `${esc(nameOf(res.lead))}s markeringar`
      const tie = res.split ? `Ni är oense, så just nu gäller ${who}. ` : res.ties.length ? `Det står lika om ${res.ties.map(esc).join(' och ')}, så där gäller ${who}. ` : ''
      put(st, `<span class="lockd">Lagets svar just nu: ${esc(listTxt(res.ans))}</span>${tie}${w}`); put(bt, ''); return
    }
    if (!res.tied) { put(st, `<span class="lockd">Lagets svar just nu: ${esc(res.ans)}</span>${w}`); put(bt, ''); return }
    put(st, res.open
      ? `<b>Ni står lika mellan ${res.tied.map(esc).join(' och ')}.</b> ${isCap ? 'Du är kapten och avgör:' : `Kaptenen ${cap} avgör.`}`
      : `<span class="lockd">Lagets svar: ${esc(res.ans)}, ${isCap ? 'du' : cap} avgjorde</span>`)
    put(bt, isCap ? res.tied.map(o => `<button class="${res.open ? 'pri' : 'sec'}${res.ans === o && !res.open ? ' on' : ''}" data-act="pick" data-q="${q.id}" data-i="${q.options.indexOf(o)}">${esc(o)}</button>`).join('') : '')
  }

  // --- Snabbhetsfrågan: spaken ---
  const pulling = {}   // frågor där kaptenen just har dragit och svaret från servern inte kommit än
  function drawLever(q, a, isCap) {
    const el = $(`lv-${q.id}`); if (!el) return
    const B = buzzInfo(S.buzz, q.id), mine = B.queue.find(x => x.team_id === me.team_id), pos = B.queue.indexOf(mine) + 1
    const write = q.layout.buzz.mode === 'write', nr = n => `${n}:${n < 3 ? 'a' : 'e'}`
    let o
    if (B.right) o = { state: B.right.team_id === me.team_id ? 'pulled win' : 'done', big: B.right.team_id === me.team_id ? '🎉' : '',
      msg: B.right.team_id === me.team_id ? '🎉 Rätt! Ni tog poängen.' : `${esc(teamName(B.right.team_id))} svarade rätt och tog poängen.` }
    else if (mine) o = { state: 'pulled', big: nr(pos),
      msg: mine.result === 'wrong' ? '❌ Fel svar, turen gick vidare.'
        : B.turn === mine ? `👉 <b>Er tur!</b> ${write ? 'Värdarna kollar ert svar.' : 'Ropa ut svaret nu!'}`
        : `Ni drog som ${nr(pos)} (${fmtMs(mine.ms)}). ${B.turn ? `${esc(teamName(B.turn.team_id))} svarar först.` : ''}` }
    else if (pulling[q.id]) o = { state: 'pulled', big: '…', msg: 'Drar…' }
    else if (!B.open) o = { state: 'locked', big: '🔒', msg: 'Spaken är låst. Värdarna släpper den när frågan är ställd.' }
    else if (write && !a.locked_at) o = { state: 'wait', big: 'DRA!', msg: `Skriv och lås ert svar först${isCap ? ', sedan kan du dra.' : `, sedan kan kaptenen ${esc(nameOf(captainId()))} dra.`}` }
    else if (!isCap) o = { state: 'wait', big: 'DRA!', msg: `⚡ Spaken är fri! Bara kaptenen ${esc(nameOf(captainId()))} kan dra.` }
    else o = { state: 'ready', big: 'DRA!', msg: '⚡ <b>Spaken är fri!</b> Dra så fort du kan.' }
    const html = leverHTML({ qid: q.id, ...o })
    if (el.dataset.k !== html) { el.dataset.k = html; el.innerHTML = html }
    $(`c-${q.id}`)?.classList.toggle('buzzready', o.state === 'ready')
    $(`bq-${q.id}`).innerHTML = queueHTML(B.queue, { me: me.team_id, turn: B.turn, nameOf: teamName, fmt: fmtMs })
  }
  async function pull(q) {
    if (!q || pulling[q.id] || buzzInfo(S.buzz, q.id).queue.some(x => x.team_id === me.team_id)) return
    pulling[q.id] = true; vibb(); updateCard(q)
    try {
      const ms = await call('buzz_pull', { p_question: q.id })
      S.buzz ??= { state: {}, list: [] }
      if (ms != null && !S.buzz.list.some(x => x.question_id === q.id && x.team_id === me.team_id))
        S.buzz.list.push({ question_id: q.id, team_id: me.team_id, ms, at: new Date().toISOString(), result: null })
    } catch {}
    pulling[q.id] = false
    await loadBuzz(); updateCard(q)
  }
  // Spaken reagerar redan när fingret nuddar skärmen, inte först när det släpper (varje tiondel räknas)
  app.addEventListener('pointerdown', e => {
    const b = e.target.closest('[data-act=pull]'); if (!b || b.disabled) return
    e.preventDefault(); b.closest('.lvwrap')?.classList.add('down')
    pull(S.questions.find(x => x.id === b.dataset.q))
  })

  // --- Timern på frågekortet ---
  function drawTimer(q) {
    const card = $(`c-${q.id}`); if (!card) return
    const t = S.timers.find(x => x.q === q.id), st = timerState(t)
    let el = $(`tm-${q.id}`)
    if (!st) { el?.remove(); return }
    if (!el) { el = document.createElement('div'); el.id = `tm-${q.id}`; el.className = 'qtimer'; (card.querySelector('.qtop') || card.querySelector('.ql')).append(el) }
    const left = secsLeft(t, S.toff), out = st === 'done' || (st === 'run' && left <= 0)
    el.className = `qtimer${out ? ' out' : st === 'pause' ? ' paused' : left <= 10 ? ' low' : ''}`
    el.textContent = out ? '⏱️ Tiden är ute' : `${st === 'pause' ? '⏸ Pausad' : '⏱️'} ${fmtSecs(left)}`
  }
  let askedT = 0
  setInterval(async () => {
    if (current()?.status !== 'open') return
    S.questions.forEach(drawTimer)
    // Tiden är slut: be databasen låsa (görs också av storbilden), sedan kommer de låsta svaren live
    if (S.timers.some(t => timerState(t) === 'run' && secsLeft(t, S.toff) <= 0) && Date.now() - askedT > 3000) {
      askedT = Date.now(); await loadTimers(); S.questions.forEach(drawTimer)
    }
  }, 250)

  // --- Skriva i det delade svaret ---
  app.addEventListener('input', e => {
    const el = e.target, qid = el.dataset.q
    if (!qid) return
    const k = +el.dataset.k, key = `${qid}:${k}`
    const a = S.answers[qid] ??= { question_id: qid, vals: [], approved_by: [], locked_at: null }
    a.vals[k] = el.value; a.approved_by = []
    pending[key] = true
    updateCard(S.questions.find(q => q.id === qid))
    sendTyping(qid, k, el.value)
    clearTimeout(timers[key])
    const v = el.value
    const save = flushers[key] = async () => {
      delete flushers[key]; clearTimeout(timers[key])
      try { await call('set_answer_field', { p_question: qid, p_index: k, p_value: v }) } catch {}
      if (!flushers[key]) delete pending[key]
    }
    timers[key] = setTimeout(save, 300)
  })

  // Enter hoppar till nästa tomma ruta i frågor med flera rutor. Ifyllda rutor och rutor där en lagkamrat skriver hoppas över.
  // Finns ingen tom ruta längre ner stängs tangentbordet, så att Godkänn syns. Enter godkänner aldrig något.
  const boxesOf = el => el.matches?.('#play input[data-q][data-k]') ? [...el.closest('.card').querySelectorAll('input[data-q][data-k]')] : []
  const nextBox = (el, all) => all.slice(all.indexOf(el) + 1).find(x => !x.disabled && !x.value.trim() && !typing[`${x.dataset.q}:${x.dataset.k}`])
  app.addEventListener('focusin', e => {   // knappen på mobilens tangentbord: Nästa eller Klar (behövs också för att Android ska skicka Enter)
    const all = boxesOf(e.target)
    if (all.length > 1) e.target.enterKeyHint = nextBox(e.target, all) ? 'next' : 'done'
  })
  app.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    const all = boxesOf(e.target)
    if (all.length < 2) return
    e.preventDefault()
    if (e.repeat) return   // håller man inne Enter ska det inte rusa iväg
    const next = nextBox(e.target, all)
    if (next) next.focus(); else e.target.blur()
  })

  // Berätta för lagkamraterna direkt vad jag skriver (snabbare än att vänta på databasen)
  let lastSend = 0, trail
  function sendTyping(q, k, v) {
    const go = () => { lastSend = Date.now(); if (S.roomOn) S.room.send({ type: 'broadcast', event: 'typing', payload: { m: me.member_id, q, k, v } }) }
    clearTimeout(trail)
    if (Date.now() - lastSend > 150) go(); else trail = setTimeout(go, 150)
  }
  function onTyping(p) {
    if (!p || p.m === me.member_id) return
    const key = `${p.q}:${p.k}`
    const a = S.answers[p.q] ??= { question_id: p.q, vals: [], approved_by: [], locked_at: null }
    if (a.locked_at) return
    a.vals[p.k] = p.v; a.approved_by = []; a.updated_by = p.m
    clearTimeout(typing[key]?.t)
    const q = S.questions.find(x => x.id === p.q)
    typing[key] = { m: p.m, t: setTimeout(() => { delete typing[key]; showTyping(p.q, p.k); if (q) updateCard(q) }, 1500) }
    if (q) updateCard(q)
    showTyping(p.q, p.k)
  }
  function showTyping(q, k) {
    const key = `${q}:${k}`, el = $(`f-${q}-${k}`), tag = $(`t-${q}-${k}`)
    if (!el || !tag) return
    const who = typing[key]
    el.classList.toggle('live', !!who)
    tag.innerHTML = who ? `<span class="pen">✏️</span> ${esc(nameOf(who.m))} skriver${document.activeElement === el ? ' här också' : ''}…` : ''
  }

  // --- Reglage: förslag, lås och röster ---
  const sldPending = {}, sldTimers = {}
  let sldDrag = null
  const colorOf = id => MEMBER_COLORS[Math.max(0, S.members.findIndex(m => m.id === id)) % MEMBER_COLORS.length]
  const sldProps = q => S.props.filter(p => p.question_id === q.id).map(p => p.member_id === me.member_id && sldPending[q.id] != null ? { ...p, vals: sldPending[q.id] } : p)
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
  // Lagets svar om rundan stängs nu: det låsta, annars kaptenens förslag, annars det låsta med flest röster
  function sldFinal(q) {
    const a = S.answers[q.id]
    if (a?.locked_at && a.vals?.length) return a.vals.map(Number)
    const n = p => S.votes.filter(v => v.question_id === q.id && v.choice === p.member_id).length
    const ps = sldProps(q).sort((x, y) => (y.member_id === captainId()) - (x.member_id === captainId()) || !!y.locked_at - !!x.locked_at || n(y) - n(x))
    return ps.length ? ps[0].vals.map(Number) : null
  }
  // v = [värde] för reglage, [x, y] i procent för fäst svar
  function sldSet(q, v) {
    v = isPin(q) ? v.map(x => Math.round(Math.max(0, Math.min(100, x)) * 100) / 100) : [sldSnap(q.layout, v[0])]
    const p = S.props.find(x => x.question_id === q.id && x.member_id === me.member_id)
    if (!p || p.locked_at) return
    sldPending[q.id] = v
    const el = document.querySelector(`#o-${q.id} .mine`)
    if (sldDrag === q.id && el) {   // under dragningen flyttas bara markören, så fingret behåller greppet
      if (isPin(q)) { el.style.left = `${v[0]}%`; el.style.top = `${v[1]}%`; PIN_EDGES.forEach(c => el.classList.toggle(c, pinEdge(q.layout.pin.ar, ...v).includes(c))) }
      else { const sl = q.layout.slider; el.style.left = `${(v[0] - sl.min) / (sl.max - sl.min) * 100}%`; el.querySelector('.sldv').textContent = sldFmt(q.layout, v[0]) }
    } else updateCard(q)
    if (!sldTimers[q.id]) sldTimers[q.id] = setTimeout(sldSend, 250, q)
  }
  async function sldSend(q) {
    sldTimers[q.id] = null
    const v = sldPending[q.id]; if (v == null) return
    try { await call('propose', { p_question: q.id, p_vals: v }) } catch {}
    const p = S.props.find(x => x.question_id === q.id && x.member_id === me.member_id)
    if (sldPending[q.id] === v && !sldTimers[q.id]) { if (p) p.vals = v; delete sldPending[q.id] }
  }
  async function sldFlush(q) { clearTimeout(sldTimers[q.id]); await sldSend(q) }
  app.addEventListener('pointerdown', e => {
    const tr = e.target.closest('.sldtrack.grab, .pinbox.grab'); if (!tr) return
    const q = S.questions.find(x => x.id === tr.dataset.q); if (!q) return
    e.preventDefault()
    sldDrag = q.id
    const sl = q.layout.slider
    const at = ev => { const b = tr.getBoundingClientRect()
      return isPin(q) ? [(ev.clientX - b.left) / b.width * 100, (ev.clientY - b.top) / b.height * 100] : [sl.min + (ev.clientX - b.left) / b.width * (sl.max - sl.min)] }
    sldSet(q, at(e))
    const onMove = ev => sldSet(q, at(ev))
    const onUp = () => {
      removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp)
      sldDrag = null; updateCard(q)
    }
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp)
  })

  // --- Ordning: flytta saker i listan ---
  const ordPending = {}, ordTimers = {}
  let dragging = null
  const ordCur = q => ordPending[q.id] || (S.answers[q.id]?.vals?.length === q.options.length ? S.answers[q.id].vals : q.options)
  function ordSet(q, items) {
    ordPending[q.id] = items
    const a = S.answers[q.id] ??= { question_id: q.id, vals: [], approved_by: [], locked_at: null }
    a.vals = items; a.approved_by = []; a.updated_by = me.member_id
    updateCard(q)
    clearTimeout(ordTimers[q.id])
    ordTimers[q.id] = setTimeout(ordSend, 250, q)
  }
  async function ordSend(q) {
    const items = ordPending[q.id]; if (!items) return
    try { await call('set_answer_order', { p_question: q.id, p_vals: items }) } catch {}
    if (ordPending[q.id] === items) delete ordPending[q.id]
  }
  const move = (arr, from, to) => { const a = [...arr]; a.splice(to, 0, a.splice(from, 1)[0]); return a }
  // Dra i ≡: raden följer fingret och byter plats med de andra när den passerar dem
  app.addEventListener('pointerdown', e => {
    const h = e.target.closest('.ordh'); if (!h) return
    const li = h.closest('.orditem'), list = li.parentElement, q = S.questions.find(x => x.id === li.dataset.q)
    if (!q || S.answers[q.id]?.locked_at) return
    e.preventDefault()
    dragging = q.id; li.classList.add('drag')
    let from = +li.dataset.i, items = ordCur(q), moved = false
    const onMove = ev => {
      const rows = [...list.children], to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2 })
      const idx = to < 0 ? rows.length - 1 : to > from ? to - 1 : to
      if (idx !== from) {
        // Flytta själva raden (inte rita om), så att fingret behåller greppet
        list.insertBefore(li, idx > from ? rows[idx].nextSibling : rows[idx])
        items = move(items, from, idx); from = idx; moved = true
        ;[...list.children].forEach((r, k) => { r.querySelector('.ordn').textContent = k + 1 })
      }
    }
    const onUp = () => {
      removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp); dragging = null
      if (moved) ordSet(q, items); else updateCard(q)
    }
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp)
  })

  // --- Para ihop: linjerna ---
  // Varje linje skickas för sig och i tur och ordning. Tills databasen har svarat ligger den kvar i pairOps, så att den syns direkt
  // och inte försvinner om en lagkompis linje kommer fram först.
  const pairOps = {}, pairChain = {}, pairPens = {}, penTimers = {}
  const withLine = (vals, i, v) => vals.map((x, k) => k === i ? v : v && x === v ? '' : x)
  const pairCur = q => (pairOps[q.id] || []).reduce((vals, op) => withLine(vals, op.i, op.v), q.fields.map((_, k) => S.answers[q.id]?.vals?.[k] || ''))
  function boardOf(q) {
    const el = $(`o-${q.id}`)
    return el.board ??= pairBoard(el, q, { onSet: (i, v) => pairSet(q, i, v), onSel: () => updateCard(q), onDrag: p => sendPen(q.id, p) })
  }
  const pairBusy = () => S.questions.some(q => isPair(q) && $(`o-${q.id}`)?.board?.busy)
  function pairSet(q, i, v) {
    const op = { i, v }, a = S.answers[q.id] ??= { question_id: q.id, vals: [], approved_by: [], locked_at: null }
    ;(pairOps[q.id] ??= []).push(op); a.approved_by = []; a.updated_by = me.member_id
    updateCard(q)
    return pairChain[q.id] = (pairChain[q.id] || Promise.resolve()).then(async () => {
      try { newerAnswer(await call('set_pair', { p_question: q.id, p_left: i, p_right: v })) } catch {}
      pairOps[q.id] = pairOps[q.id].filter(x => x !== op)
      if ($(`c-${q.id}`)) updateCard(q)
    })
  }
  // Raderna kan komma fram i fel ordning. En äldre får aldrig ersätta en nyare.
  function newerAnswer(row) {
    const old = row && S.answers[row.question_id]
    if (row && !(Date.parse(old?.updated_at) > Date.parse(row.updated_at))) S.answers[row.question_id] = row
  }
  // Visa lagkompisarna var fingret är medan linjen dras
  let penAt = 0, penTrail
  function sendPen(q, p) {
    const go = () => { penAt = Date.now(); if (S.roomOn) S.room.send({ type: 'broadcast', event: 'pen', payload: { m: me.member_id, q, p } }) }
    clearTimeout(penTrail)
    if (!p || Date.now() - penAt > 80) go(); else penTrail = setTimeout(go, 80)
  }
  function onPen(x) {
    const q = x && x.m !== me.member_id && S.questions.find(q => q.id === x.q); if (!q || !isPair(q)) return
    const key = `${x.q}:${x.m}`, all = pairPens[x.q] ??= {}, off = () => { delete all[x.m]; if ($(`c-${x.q}`)) updateCard(q) }
    clearTimeout(penTimers[key])
    const p = x.p
    if (!p || !['l', 'r'].includes(p.s) || ![p.i, p.k, p.y].every(Number.isFinite)) return off()
    all[x.m] = { s: p.s, i: p.i, k: p.k, y: p.y }
    penTimers[key] = setTimeout(off, 2500)
    if ($(`c-${x.q}`)) updateCard(q)
  }

  // --- Kasta in: förslag som är på väg till databasen syns direkt, och borttagna försvinner direkt ---
  const brainAdd = {}, brainDel = {}
  function brainView(q) {
    const a = S.answers[q.id] || {}, vals = [...(a.vals || [])], owners = [...(a.owners || [])]
    for (const t of brainDel[q.id] || []) { const i = vals.findIndex((v, k) => v === t && owners[k] === me.member_id); if (i >= 0) { vals.splice(i, 1); owners.splice(i, 1) } }
    for (const t of brainAdd[q.id] || []) if (!vals.some(v => v.toLowerCase() === t.toLowerCase())) { vals.push(t); owners.push(me.member_id) }
    return { vals, owners }
  }
  const same = (a, b) => a.toLowerCase() === b.toLowerCase() || (!!norm(a) && norm(a) === norm(b))
  app.addEventListener('submit', async e => {
    const form = e.target.closest('.brainform'); if (!form) return
    e.preventDefault()
    const qid = form.dataset.bq, q = S.questions.find(x => x.id === qid), inp = $(`bi-${qid}`)
    const t = inp.value.trim().replace(/\s+/g, ' ').slice(0, 100)
    if (!q || !t || S.answers[qid]?.locked_at) return
    const { vals } = brainView(q), max = q.layout.brain.max
    const dup = vals.find(v => same(v, t))
    inp.value = ''; inp.focus()
    if (dup) { toast(`"${dup}" finns redan i listan`); return }
    if (max && vals.filter(v => String(v).trim()).length >= max) { toast(`Listan är full (${max} av ${max} förslag)`); return }
    ;(brainAdd[qid] ??= []).push(t)
    const a = S.answers[qid]; if (a) a.approved_by = (a.approved_by || []).filter(x => x !== me.member_id)
    updateCard(q)
    try {
      const added = await call('brain_add', { p_question: qid, p_text: t })
      const row = S.answers[qid] ??= { question_id: qid, vals: [], owners: [], approved_by: [], locked_at: null }
      if (added && !(row.vals || []).some(v => v.toLowerCase() === t.toLowerCase())) { row.vals = [...(row.vals || []), t]; row.owners = [...(row.owners || []), me.member_id] }
      if (added === false) toast(`"${t}" finns redan i listan`)
    } catch {}
    brainAdd[qid] = (brainAdd[qid] || []).filter(x => x !== t)
    updateCard(q)
  })
  async function brainRemove(q, t) {
    const a = S.answers[q.id]
    if (!a || t == null || !(a.vals || []).some((v, j) => v === t && a.owners?.[j] === me.member_id)) return
    ;(brainDel[q.id] ??= []).push(t); updateCard(q)
    try {
      await call('brain_remove', { p_question: q.id, p_text: t })
      const k = (a.vals || []).findIndex((v, j) => v === t && a.owners?.[j] === me.member_id)
      if (k >= 0) { a.vals = a.vals.filter((_, j) => j !== k); a.owners = a.owners.filter((_, j) => j !== k) }
    } catch {}
    brainDel[q.id] = (brainDel[q.id] || []).filter(x => x !== t)
    updateCard(q)
  }

  // --- Knappar ---
  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]')
    if (!b) return
    const qid = b.dataset.q, q = S.questions.find(x => x.id === qid)
    if (!b.disabled && ['ok', 'veto', 'slock', 'pick', 'hoist'].includes(b.dataset.act)) vibb()   // Godkänn, veto, lås förslag, kaptenens val, hissa flaggan
    if (b.dataset.act === 'flag') { setFlag(b.dataset.k, b.dataset.v); return }
    if (b.dataset.act === 'hoist') { hoistFlag(b); return }
    if (b.dataset.act === 'ashore' || b.dataset.act === 'aboard') {
      b.disabled = true
      try {
        await call(b.dataset.act === 'ashore' ? 'leave_ship' : 'return_to_ship', { p_team: me.team_id })
        const m = S.members.find(x => x.id === me.member_id); if (m) m.ashore = b.dataset.act === 'ashore'
        toast(b.dataset.act === 'ashore' ? 'Du har gått i land. Styrman har rodret.' : 'Välkommen ombord! Du har rodret igen.')
      } catch {}
      b.disabled = false; drawHeader(); updateAll(); return
    }
    if (b.dataset.act === 'sstep') { const p = sldProps(q).find(x => x.member_id === me.member_id); if (p) sldSet(q, [Number(p.vals[0]) + q.layout.slider.step * +b.dataset.d]); return }
    if (b.dataset.act === 'bdel') { brainRemove(q, b.dataset.t); return }
    if (b.dataset.act === 'pdel') { boardOf(q).unsel(); pairSet(q, +b.dataset.i, ''); return }
    if (b.dataset.act === 'pull') { pull(q); return }   // tangentbordet (fingret tas av pointerdown ovan)
    if (b.dataset.act === 'up' || b.dataset.act === 'down') { const i = +b.dataset.i; ordSet(q, move(ordCur(q), i, i + (b.dataset.act === 'up' ? -1 : 1))); return }
    // Flera kan vara rätt: går att trycka hur snabbt som helst, så knappen låses inte medan rösten sparas
    if (b.dataset.act === 'vote' && isMulti(q)) { toggleVote(q, q.options[+b.dataset.i]); return }
    b.disabled = true
    try {
      // Ordning som ingen har rört än: spara listan som den står innan den godkänns
      if (q && isOrd(q) && (b.dataset.act === 'ok' || b.dataset.act === 'veto')) {
        if (ordPending[qid]) { clearTimeout(ordTimers[qid]); await ordSend(q) }
        else if (!S.answers[qid]?.vals?.length) await call('set_answer_order', { p_question: qid, p_vals: ordCur(q) })
      }
      if (q && isPair(q)) await pairChain[qid]   // linjerna ska vara sparade innan de godkänns
      if (b.dataset.act === 'sadd') {
        const sl = q.layout.slider, v = isPin(q) ? [50, 50] : [sldSnap(q.layout, (sl.min + sl.max) / 2)]
        S.props.push({ question_id: qid, member_id: me.member_id, team_id: me.team_id, vals: v, locked_at: null, created_at: new Date().toISOString() })
        updateCard(q)
        await call('propose', { p_question: qid, p_vals: v })
      }
      if (b.dataset.act === 'slock') {
        await sldFlush(q)
        const p = S.props.find(x => x.question_id === qid && x.member_id === me.member_id)
        if (p) p.locked_at = new Date().toISOString()
        S.votes = S.votes.filter(v => !(v.question_id === qid && v.member_id === me.member_id))
        S.votes.push({ question_id: qid, member_id: me.member_id, choice: me.member_id, voted_at: new Date().toISOString() })
        updateCard(q)
        await call('lock_proposal', { p_question: qid })
      }
      if (b.dataset.act === 'sdel') {
        clearTimeout(sldTimers[qid]); sldTimers[qid] = null; delete sldPending[qid]
        S.props = S.props.filter(p => !(p.question_id === qid && p.member_id === me.member_id))
        S.votes = S.votes.filter(v => !(v.question_id === qid && v.choice === me.member_id))
        updateCard(q)
        await call('remove_proposal', { p_question: qid })
      }
      if (b.dataset.act === 'svote') {
        S.votes = S.votes.filter(v => !(v.question_id === qid && v.member_id === me.member_id))
        S.votes.push({ question_id: qid, member_id: me.member_id, choice: b.dataset.m, voted_at: new Date().toISOString() })
        updateCard(q)
        await call('vote_proposal', { p_question: qid, p_owner: b.dataset.m })
      }
      if (b.dataset.act === 'spick') await call('pick_proposal', { p_question: qid, p_owner: b.dataset.m })
      if (b.dataset.act === 'ok') await call('approve_answer', { p_question: qid })
      if (b.dataset.act === 'veto') {
        await call('veto_answer', { p_question: qid })
        vetoAt[qid] = Date.now()
        const tick = () => { if (!vetoAt[qid]) return; const left = undoLeft(q); if (!left) delete vetoAt[qid]; else setTimeout(tick, 1000); if ($(`c-${qid}`)) updateCard(q) }
        tick()
      }
      if (b.dataset.act === 'undo') { await call('undo_veto', { p_question: qid }); delete vetoAt[qid] }
      if (b.dataset.act === 'vote') {
        const choice = q.options[+b.dataset.i]
        S.votes = S.votes.filter(v => !(v.question_id === qid && v.member_id === me.member_id))
        S.votes.push({ question_id: qid, member_id: me.member_id, choice, voted_at: new Date().toISOString() })
        updateCard(q)
        await call('cast_vote', { p_question: qid, p_choice: choice })
      }
      if (b.dataset.act === 'bet') {
        const n = +b.dataset.n   // syns direkt, databasen hinner ikapp
        S.bets = [...(S.bets || []).filter(v => !(v.question_id === qid && v.member_id === me.member_id)), { question_id: qid, member_id: me.member_id, stake: n, voted_at: new Date().toISOString() }]
        updateAll(); await call('bet_vote', { p_question: qid, p_stake: n })
      }
      if (b.dataset.act === 'betveto') { vibb(); await call('bet_veto', { p_question: qid, p_stake: +b.dataset.n }) }
      if (b.dataset.act === 'betopen') await call('bet_veto', { p_question: qid, p_stake: null })
      if (b.dataset.act === 'pick') await call('captain_pick', { p_question: qid, p_choice: q.options[+b.dataset.i] })
    } catch {}
    b.disabled = false
  })

  // Platsen i laget finns kvar: väljer man laget igen på startsidan är man tillbaka
  $('home').onclick = () => { try { localStorage.removeItem(SAVED) } catch {}; location.href = '/?app' }
  $('reset').onclick = async () => { localStorage.removeItem(SAVED); await sb.auth.signOut(); location.href = location.pathname + (S.code && S.code !== 'test' ? '?quiz=' + S.code : '') }

  // --- Live-uppdateringar ---
  async function refreshAll() {
    if (moved) return
    await Promise.all([loadMembers(), loadRounds(), loadDisplay(), loadFlags(), loadTimers(), loadBuzz(), loadTrap()])
    await loadPlay()
    if (moved) return
    drawHeader(); drawPlay(); S.drawInstall?.()
  }

  async function startLive() {
    await loadTeam()
    S.rx = reactionBar(S.team.quiz_id, me.member_id); S.rx.set(false)
    // Förslaget om hemskärmen: bara när ingen runda är öppen och ingen timer går
    S.drawInstall = installCard($('install'), () => current()?.status !== 'open' && !['reveal', 'scores', 'podium'].includes(S.display?.mode) && !S.timers.some(t => timerState(t) === 'run'))
    installLink($('instlink'))
    QRCode.toDataURL(`${location.origin}/?lag=${S.lag}`, { margin: 1, width: 280 }).then(u => { $('qr').src = u })
    await refreshAll()

    const ch = sb.channel(`lag-${me.team_id}`)
    S.ch = ch
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'members', filter: `team_id=eq.${me.team_id}` }, async () => { await loadMembers(); drawHeader(); updateAll() })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'members', filter: `team_id=eq.${me.team_id}` }, p => {
        // Bara när någon går i land eller kommer tillbaka (inte varje "jag är här")
        const m = S.members.find(x => x.id === p.new?.id)
        if (m && m.ashore !== p.new.ashore) { m.ashore = p.new.ashore; drawHeader(); updateAll() }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rounds', filter: `quiz_id=eq.${S.team.quiz_id}` }, async () => { await Promise.all([loadRounds(), loadTrap()]); await loadPlay(); if (moved) return; drawPlay(); drawFlag(); S.drawInstall?.() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `quiz_id=eq.${S.team.quiz_id}` }, p => {
        const row = p.new; if (!row?.id) return
        if (row.id === me.team_id) {
          // Laget har ändrats: någon har flyttats, bytt telefon eller bett om att få gå med
          if (row.roster_rev !== undefined && row.roster_rev !== S.team.roster_rev) loadMembers().then(() => { if (!moved) { drawHeader(); updateAll() } })
          S.team = { ...S.team, ...row, flag: flagPending ? S.team.flag : row.flag }
        }
        else { S.others = (S.others || []).filter(t => t.id !== row.id); S.others.push(row) }
        drawHeader()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'answers', filter: `team_id=eq.${me.team_id}` }, p => {
        const row = p.new; if (!row?.question_id) return
        if (isPair(S.questions.find(x => x.id === row.question_id))) newerAnswer(row)
        else S.answers[row.question_id] = ordPending[row.question_id] ? { ...row, vals: ordPending[row.question_id] } : row
        const q = S.questions.find(x => x.id === row.question_id); if (q) { updateCard(q); updateAll() }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'votes', filter: `team_id=eq.${me.team_id}` }, p => {
        const row = p.new?.question_id ? p.new : p.old
        S.votes = S.votes.filter(v => !(v.question_id === row.question_id && v.member_id === row.member_id))
        if (p.eventType !== 'DELETE') S.votes.push(p.new)
        updateAll()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'proposals', filter: `team_id=eq.${me.team_id}` }, p => {
        const row = p.new?.question_id ? p.new : p.old
        S.props = S.props.filter(x => !(x.question_id === row.question_id && x.member_id === row.member_id))
        if (p.eventType !== 'DELETE') S.props.push(p.new)
        updateAll()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bets', filter: `team_id=eq.${me.team_id}` }, p => {
        if (!p.new?.question_id) return
        S.bets = [...(S.bets || []).filter(v => !(v.question_id === p.new.question_id && v.member_id === p.new.member_id)), p.new]; updateAll()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stakes', filter: `team_id=eq.${me.team_id}` }, p => {
        if (!p.new?.question_id) return
        S.stakes = [...(S.stakes || []).filter(x => x.question_id !== p.new.question_id), p.new]; updateAll()
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${S.team.quiz_id}` }, async p => {
        if (p.new && 'reactions_on' in p.new) S.reactOn = p.new.reactions_on !== false
        if (p.new && 'test_mode' in p.new) setTest(p.new.test_mode)
        if (p.new?.team_max) S.max = p.new.team_max
        // Ett lag har tagits bort eller kommit tillbaka. Var det mitt?
        if (p.new?.teams_rev !== S.teamsRev) { S.teamsRev = p.new?.teams_rev; loadOthers(); loadMembers() }
        await Promise.all([loadDisplay(), loadTimers()]); updateAll(); S.drawInstall?.()
        // En nollställning går alltid tillbaka till lobbyn. Finns laget kvar?
        if (S.display?.mode === 'lobby') loadMembers()
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') { setConn(true); refreshAll() }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setConn(false)
      })

    // Lagets eget rum: vad någon skriver just nu och vilka som är inne. Det är privat, så bara laget kommer in.
    // Svaren går via databasen ovan, så de fungerar även om rummet krånglar. Då räknas alla som inne.
    const room = S.room = sb.channel(`lagrum-${me.team_id}`, { config: { private: true, presence: { key: me.member_id } } })
    room.on('broadcast', { event: 'typing' }, ({ payload }) => onTyping(payload))
      .on('broadcast', { event: 'pen' }, ({ payload }) => onPen(payload))
      .on('presence', { event: 'sync' }, () => { S.online = new Set(Object.keys(room.presenceState())); S.synced = true; drawHeader(); updateAll() })
    joinPrivate(room, status => {
      S.roomOn = status === 'SUBSCRIBED'
      if (S.roomOn) room.track({ at: Date.now() })
      else if (S.synced) { S.synced = false; drawHeader(); updateAll() }
    })

    // Spaken och kön i snabbhetsfrågan
    listenBuzz(S.team.quiz_id, async () => { await loadBuzz(); S.questions.filter(isBuzz).forEach(updateCard); updateAll() }, `spak-lag-${me.team_id}`)

    // Trappan: en ny ledtråd, eller ett lag som har låst
    listenTrap(S.team.quiz_id, async () => { await loadTrap(); updateAll() }, `trappa-lag-${me.team_id}`)

    // Åsikter: någon annans röst ändrar inget här, så bara när värdarna öppnar eller stänger hämtas läget
    listenPolls(S.team.quiz_id, async p => {
      const s = S.display?.mode === 'slide' && pollOf(S.display.slide) ? S.display.slide.id : null
      if (!s || (p.slide && p.slide !== s) || p.open === S.poll?.st?.open) return
      await loadPoll(s); updateAll()
    }, `asikter-lag-${me.team_id}`)

    // "Jag är här" till databasen var 15:e sekund, och direkt när telefonen vaknar
    const beat = () => sb.rpc('heartbeat', { p_team: me.team_id })
    beat(); setInterval(beat, 15000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { beat(); refreshAll() } else flushAll()
    })
    addEventListener('pagehide', flushAll)
    addEventListener('online', () => { beat(); refreshAll() })
    addEventListener('offline', () => setConn(false))
  }

  // Skicka allt som väntar på att sparas, direkt (när fliken stängs, byts eller telefonen låses)
  function flushAll() {
    Object.values(flushers).forEach(f => f())
    Object.keys(sldTimers).forEach(id => { if (sldTimers[id]) { const q = S.questions.find(x => x.id === id); if (q) sldFlush(q) } })
    Object.keys(ordTimers).forEach(id => { clearTimeout(ordTimers[id]); const q = S.questions.find(x => x.id === id); if (q && ordPending[id]) ordSend(q) })
    if (flagT) saveFlag()
  }

  // Liten rad överst när kontakten med servern är borta. Allt hämtas på nytt när den kommer tillbaka.
  let connT
  function setConn(ok) {
    clearTimeout(connT)
    const el = $('conn'); if (!el) return
    if (ok) { el.hidden = true; return }
    // Vänta lite, så att ett kort avbrott (t.ex. när skärmen tänds) inte blinkar till
    connT = setTimeout(() => { if (moved) return; el.hidden = false; el.textContent = '📡 Tappade kontakten, kopplar upp igen…' }, 2500)
  }

  startLive().catch(e => toast(nice(e)))
}
