// Storbilden: det publiken ser på skärmen när ni växlar bort från Keynote.
// Den styrs helt från värdvyn och visar bara det värdarna har valt.
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc } from './ui.js'
import { fx, mainOf, lines, sldFmt, brainMatch, brainBonus } from './grade.js'
import { pinBoardHTML } from './qcards.js'
import { fullPoints, marksOf } from './facit.js'
import { betReveal, fetchBets, isBetting } from './bet.js'
import { isMulti, revealRow, hasPics, chipsHTML, listTxt, optText, autoName } from './mc.js'
import { revealPair } from './pair.js'
import { flagSVG } from './flag.js'
import { showSlideIn, activateVideos, controlVideo, setVideoVolume, liveSlide } from './slides.js'
import { createPlayer, stepOf } from './anim.js'
import { bigScreenChrome } from './screen.js'
import { getFile, savedFile } from './offline.js'
import { cameraReceiver } from './camera.js'
import { castReceiver } from './cast.js'
import { screenColors } from './farger.js'
import { createHarbor } from './harbor.js'
import { reactionStream } from './reactions.js'
import { fetchTimers, timerState, secsLeft, fmtSecs, shipBell, unlockAudio, fanfare, wheelTick, teamSound, wrongBuzz } from './timer.js'
import { numberQuestions, revealedQuestion, findRevealed, stripNo } from './numbers.js'
import { fetchTrap, listenTrap, trapView, fillTrap, trapFull, trapHTML } from './trap.js'
import { createSpinner, wheelFont, withFields } from './wheel.js'
import { pollOf, fetchPoll, listenPolls, fillPoll } from './poll.js'
import { fetchBuzz, listenBuzz, buzzInfo, queueOf, fmtMs } from './buzz.js'

export async function bigScreen(app, quizCode) {
  document.body.classList.add('big')
  // På en tv som man castar till finns ingen som kan klicka, så där behövs varken helskärmsknapp eller tips
  const cast = !!navigator.presentation?.receiver
  if (cast) castReceiver(); else bigScreenChrome()
  const colors = screenColors()
  let mode = null
  let last = null, quizId = null, qr = '', lastQ = null, lastStep = 0, lastSlide = null, lastSlideKey = null, lastMedia = null
  // Videovolymen styrs från Kör quiz och sparas här, så nästa video får samma volym
  let vol = Number(localStorage.getItem('storbild-volym') ?? 1)
  if (!Number.isFinite(vol) || vol < 0 || vol > 1) vol = 1
  const takeVol = m => { if (m && Number.isFinite(m.vol) && m.vol >= 0 && m.vol <= 1) { vol = m.vol; localStorage.setItem('storbild-volym', vol) } }

  async function refresh() {
    colors()
    const { data, error } = await sb.rpc('public_display', { p_quiz_code: quizCode })
    if (error || !data) return
    mode = data.mode
    data.slide = withFields(liveSlide(data.slide, data.live), data.media)   // en skickad livefråga syns i stället för rubriken, och hjulet kan ha fått sina fält av åsikterna
    if (data.mode === 'slide' && pollOf(data.slide)) await loadPoll(data.quiz_id, data.slide.id)
    shown = data
    loadBonus(data.quiz_id)
    if (quizId) { if (data.mode === 'slide' || data.mode === 'reveal') await Promise.all([loadBuzz(), hasTrap(data.slide) && loadTrap()]); drawBuzz(); drawTrap() }
    if (data.quiz_id) loadTimers(data.quiz_id)
    drawBet(data)
    if (data.quiz_id && data.mode !== 'slide' && data.mode !== 'camera') await loadFlags(data.quiz_id)
    // Avslöjandet: ta reda på vilken fråga det är, så att rätt nummer syns
    if (data.mode === 'reveal') {
      const [, qid] = await Promise.all([loadQs(data.quiz_id), revealedQuestion(data.quiz_id)])
      data.qid = qid
      const q = findRevealed(allQs, data); data.nr = q?.nr; data.qid = q?.id
    }
    if (data.mode === 'slide') await takeSaved(data.slide)
    const key = JSON.stringify(data) + JSON.stringify(teamList)
    if (key === last) { drawPoll(); return }
    last = key
    harbor.update(teamList, data.mode === 'lobby')
    if (!quizId) { quizId = data.quiz_id; listen(); listenPolls(quizId, async () => { const s = shown?.slide; if (shown?.mode === 'slide' && pollOf(s)) { await loadPoll(quizId, s.id); drawPoll() } }, 'asikter-storbild'); startReactions(); startBuzz(); startTrap(); cameraReceiver(quizId, camVideo, s => camView.classList.toggle('live', s === 'connected')) }
    if (!qr) qr = await QRCode.toDataURL(`${location.origin}/${quizCode !== 'test' ? '?quiz=' + quizCode : ''}`, { margin: 1, width: 600 })
    // Animera bara när en ny fråga avslöjas, inte varje gång en poäng ändras
    const fresh = data.mode === 'reveal' && (data.qid || data.label) !== lastQ
    // Para ihop: step är hur många linjer som är framme. Trappan: ledtråden som visas igen. Utan step är allt framme, med poängen.
    data.newLine = data.mode === 'reveal' && data.step > 0 && (fresh || data.step !== lastStep)
    data.newPoints = data.mode === 'reveal' && !data.step && (fresh || lastStep > 0)
    lastStep = data.mode === 'reveal' && data.step || 0
    lastQ = data.mode === 'reveal' ? data.qid || data.label : null
    // Kameran ligger ovanpå allt. Slajden töms så att en video under inte spelar vidare.
    document.body.classList.toggle('cammode', data.mode === 'camera')
    if (data.mode === 'camera') {
      document.body.classList.remove('slidemode')
      app.innerHTML = ''; lastSlide = null; lastSlideKey = null; anim.reset(); spinner.reset()
      return
    }
    // Presentationen fyller hela skärmen, med svarta kanter om formatet inte är 16:9
    document.body.classList.toggle('slidemode', data.mode === 'slide')
    if (data.mode === 'slide') {
      // Samma slajd som förut (t.ex. en ändring i redigeraren): byt utan övergång
      let wrap = app.querySelector('.slidewrap')
      if (!wrap) { app.innerHTML = '<div class="slidewrap"></div>'; wrap = app.querySelector('.slidewrap') }
      cacheVideos(data.videos)
      // Rita bara om när slajden ändrats, annars skulle en video som spelar börja om
      const sk = JSON.stringify(data.slide)
      if (sk !== lastSlideKey) {
        const sid = data.slide && data.slide.id + (isBetting(data) ? ':satsa' : ''), isNew = sid !== lastSlide   // när frågan visas efter satsningen börjar slajden om, med video och allt
        const old = isNew && !!stage()
        showSlideIn(wrap, data.slide, { animate: isNew }); drawTrap()
        // Animationen börjar när slajdens övergång är klar
        anim.show(stage(), data.slide, stepOf(data.slide, data.media), { fresh: isNew, delay: old && data.slide?.transition && data.slide.transition !== 'none' ? 600 : 0 })
        if (isNew && data.media?.slide === data.slide?.id) takeVol(data.media)
        if (data.slide) activateVideos(stage(), data.slide, vcache, i => isNew && !anim.hidden(i), vol)
        if (isNew) lastMedia = data.media?.n   // ett gammalt play-kommando ska inte starta videon igen
        lastSlideKey = sk; lastSlide = sid
      } else anim.show(stage(), data.slide, stepOf(data.slide, data.media))   // nästa delmoment
      const m = data.media
      if (m?.n && m.n !== lastMedia && m.slide === data.slide?.id) {
        lastMedia = m.n
        takeVol(m)
        if (m.cmd === 'vol') setVideoVolume(stage(), vol)
        else { setVideoVolume(stage(), vol); controlVideo(stage(), m.i, m.cmd).catch(needClick) }
      }
      spinner.show(stage(), data.slide, data.media); drawPoll()
      return
    }
    lastSlide = null; lastSlideKey = null; anim.reset(); spinner.reset()
    jackAt = null
    app.innerHTML = `<div class="${fresh || (data.newPoints && data.layout?.trap) ? 'anim' : ''}">${draw(data)}</div>`
    if (data.mode === 'lobby') harbor.layout()   // nu går det att mäta var texten slutar
    // Jackpot på Kasta in: fanfar när lagets rad dyker upp
    if (fresh && jackAt != null) { const at = jackAt; setTimeout(() => { if (!fanfare()) needSound() }, at * 1000) }
  }

  // Åsikter (src/poll.js): staplarna och lapparna fylls i på slajden som syns
  let P = null, pollNr = 0
  async function loadPoll(quiz, id) { const nr = ++pollNr, st = await fetchPoll(quiz, id); if (st !== undefined && nr === pollNr) P = { id, st } }
  function drawPoll() { const s = shown?.slide; if (shown?.mode === 'slide' && P?.id === s?.id) fillPoll(stage(), s, P.st) }

  // Lagens flaggor (lag utan egen flagga får en utifrån namnet)
  let flags = {}, teamList = []
  async function loadFlags(id) {
    const { data } = await sb.from('teams').select('name, flag, flag_ready').eq('quiz_id', id).order('created_at')
    if (!data) return
    flags = Object.fromEntries(data.map(t => [t.name, t.flag]))
    teamList = data.map(t => ({ name: t.name, flag: t.flag, ready: !!t.flag_ready }))
  }
  const harbor = createHarbor()

  // Reaktionerna från mobilerna, och värdarnas av/på-knapp
  let rx = null
  async function startReactions() {
    rx = reactionStream(quizId)
    const { data } = await sb.from('quizzes').select('reactions_on, test_mode').eq('id', quizId).single()
    rx.set(data?.reactions_on)
    setTest(data?.test_mode)
  }
  // Orange rand när värdarna kör i testläge, så att ingen råkar köra en riktig kväll så
  const band = document.createElement('div'); band.className = 'testband big'; band.textContent = '🧪 TESTLÄGE'; band.hidden = true
  document.body.append(band)
  const setTest = on => { band.hidden = !on; document.body.classList.toggle('testmode', !!on) }
  const tf = (name, cls = 'frow') => flagSVG(flags[name], name, cls)

  // Kamerabilden från telefonen. Ligger utanför resten så att anslutningen överlever omritningar.
  const camView = document.createElement('div'); camView.id = 'camview'; camView.className = 'camfit'
  camView.innerHTML = '<video playsinline muted autoplay></video><p class="camwait">Väntar på kameran… Skanna QR-koden under Kamera i Kör quiz.</p>'
  document.body.append(camView)
  const camVideo = camView.querySelector('video')

  // Animationerna på slajden (src/anim.js). En video som startar själv väntar tills den syns, och pausas om den försvinner.
  const anim = createPlayer({ onItem: (i, on) => {
    const it = shown?.slide?.items?.[i]; if (it?.type !== 'video' || (on && !it.autoplay)) return
    controlVideo(stage(), i, on ? 'play' : 'pause').catch(needClick)
  } })
  // Snurrhjulet (src/wheel.js), med knäpp för varje handtag och fanfar när temat visas
  const spinner = createSpinner({ tick: () => { if (!wheelTick()) needSound() }, done: () => { if (!fanfare()) needSound() } })
  const stage = () => app.querySelector('.slidewrap .stage:not(.leaving)')

  // Egna videor laddas ner i förväg, en i taget, så de spelar direkt och utan hack.
  // Oftast har Kör quiz redan laddat ner dem till datorn, och då används de filerna.
  const vcache = new Map(), vwant = new Set()
  async function cacheVideos(list) {
    const todo = (list || []).filter(u => !vwant.has(u)); if (!todo.length) return
    todo.forEach(u => vwant.add(u))
    for (const u of todo) { try { const b = await getFile(u); if (!vcache.has(u)) vcache.set(u, URL.createObjectURL(b)) } catch { vwant.delete(u) } }
  }
  // Ligger slajdens video redan på datorn ska den spelas därifrån, även när storbilden nyss har öppnats
  async function takeSaved(slide) {
    for (const it of slide?.items || []) if (it.type === 'video' && it.src && !vcache.has(it.src)) {
      const b = await savedFile(it.src); if (b && !vcache.has(it.src)) vcache.set(it.src, URL.createObjectURL(b))
    }
  }
  // Webbläsaren låter bara video med ljud spela efter ett klick i fönstret
  function needClick() {
    if (cast || document.querySelector('.clickhint')) return
    const h = document.createElement('div'); h.className = 'clickhint'
    h.textContent = 'Klicka en gång på storbilden så att videon får spela med ljud'
    document.body.append(h)
    document.addEventListener('pointerdown', () => h.remove(), { once: true })
    document.addEventListener('keydown', () => h.remove(), { once: true })
  }

  // Frågan med sitt nummer, t.ex. "Fråga 7 · Vem sjöng Euphoria?"
  const qtitle = d => `${d.nr ? `Fråga ${d.nr} · ` : ''}${stripNo(d.label)}`
  function draw(d) {
    if (d.mode === 'lobby') {
      // Lag som har hissat flaggan guppar i hamnen (se harbor.js). Här syns bara de som inte är klara än.
      const wait = teamList.filter(t => !t.ready)
      // Kaptensregeln är rubriken, så att det aldrig råder tvekan vid borden om vem som skannar
      return `<div class="blobby"><div><p class="btitle">${esc(d.title)}</p>
          <h1 class="bcap">⚓ En kapten per lag skannar här</h1>
          <p class="bcrew">Resten av laget skannar från kaptenens mobil</p>
        ${wait.length ? `<div class="tchips bwait"><em>Gör sin flagga:</em>${wait.map(t => `<span>${tf(t.name, 'fchip')}${esc(t.name)}</span>`).join('')}</div>` : ''}</div>
        <div class="bjoin"><img class="bqr" src="${qr}" alt="QR-kod för att gå med">
          ${d.join_code ? `<p class="bapp">Har du redan Quizahoy-appen?<br>Skriv in koden</p><p class="bcode">${esc(String(d.join_code).toUpperCase())}</p>` : ''}</div></div>`
    }
    if (d.mode === 'status') return `
      <h1>${esc(d.round || 'Rundan')} pågår</h1><p class="sub">Fylld prick betyder låst svar</p>
      ${d.rows.map(r => `<div class="brow"><span>${tf(r.team, 'fstat wave')}${esc(r.team)}</span><span class="dots">${(r.states || []).map(s => `<i class="${s}"></i>`).join('')}</span></div>`).join('')}`
    if (d.mode === 'grading') return `<div class="bl"><div><h1>Värdarna rättar</h1><p class="sub">Snart avslöjas svaren</p></div></div>`
    if (d.mode === 'reveal') {
      if (d.bet?.shown) return betReveal(d, { title: qtitle(d), full: fullPoints(d), fx, name: r => tf(r.team) + esc(r.team),
        facit: d.layout?.mc && hasPics(d) ? chipsHTML(d, [d.facit].flat()) : `<div class="facit">${esc(d.kind === 'mc' ? listTxt(d.facit) : (d.facit || []).map(mainOf).join(' · '))}</div>`,
        answer: r => { const a = [r.final ?? []].flat().filter(x => String(x).trim()); return !a.length ? 'Blankt' : esc(d.kind === 'mc' ? a.map(o => optText(d, o) || autoName(d.options.indexOf(o))).join(', ') : a.join(' · ')) } })
      // Flerval med bilder eller flera rätta: alla alternativ på rad, de rätta tänds och flaggorna visar vilka lag som valde vad
      if (d.layout?.mc && d.options) {
        const pts = r => r.points == null ? null : Number(r.points), full = fullPoints(d), multi = isMulti(d), chose = r => [r.final ?? []].flat()
        const cls = p => p == null ? '' : p >= full ? 'right' : p > 0 ? 'half' : 'wrong'
        return `<p class="sub">${esc(qtitle(d))}</p>${revealRow(d, o => d.rows.filter(r => chose(r).includes(o)).map(r => tf(r.team, 'fchip')).join(''))}
          <div class="mcrows">${d.rows.map((r, i) => { const p = pts(r), a = chose(r)
            return `<div class="ra ${cls(p)}" style="animation-delay:${1.6 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${!a.length ? 'Blankt' : multi ? `${a.filter(o => d.facit.includes(o)).length} av ${d.facit.length} rätt` : esc(a[0])}</span><b>${p == null ? '' : (p >= full ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}</div>`
      }
      // Para ihop: sakerna på två sidor, linjerna en i taget med flaggorna för lagen som hade rätt, och sist poängen
      if (d.layout?.pair) {
        const N = d.fields.length, k = d.step || N, done = !d.step, pts = r => done && r.points != null ? Number(r.points) : null
        const cls = p => p == null ? '' : p >= N ? 'right' : p > 0 ? 'half' : 'wrong'
        return `<div class="kp-rev"><p class="sub">${esc(qtitle(d))}</p>
          ${revealPair(d, k, i => d.rows.filter(r => marksOf(d, r.final, d.facit, r.marks)[i] === 1).map(r => tf(r.team, 'fchip')).join(''), d.newLine)}
          <div class="kp-teams${d.newPoints ? ' new' : ''}">${d.rows.map(r => { const p = pts(r)
            return `<div class="${cls(p)}">${tf(r.team, 'fchip')}<span>${esc(r.team)}</span><b>${p == null ? '' : `${fx(p)} p`}</b></div>` }).join('')}</div></div>`
      }
      const max = d.kind === 'mc' ? 1 : (d.fields || []).length || 1
      // Fäst svar: bilden med ringarna och lagens nålar
      if (d.layout?.pin) {
        const pts = r => r.points == null ? null : Number(r.points), cls = p => p == null ? '' : p >= 1 ? 'right' : p > 0 ? 'half' : 'wrong'
        return `<p class="sub">${esc(qtitle(d))}</p>
          <div class="bpin">${pinBoardHTML(d.layout, d.facit, d.rows.map((r, i) => ({ label: r.team, x: r.final?.[0], y: r.final?.[1], cls: cls(pts(r)), delay: 0.8 + i * 0.6 })))}
          <div>${d.rows.map((r, i) => { const p = pts(r)
            return `<div class="ra ${cls(p)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${r.final?.length ? '' : 'Blankt'}</span><b>${p == null ? '' : (p >= 1 ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}</div></div>`
      }
      // Reglage: facit på en linje med det gröna och gula spannet, och lagens svar som markörer
      if (d.layout?.slider) {
        const sl = d.layout.slider, [f, g, y] = (d.facit || []).map(Number)
        const pc = v => Math.max(0, Math.min(100, (Number(v) - sl.min) / (sl.max - sl.min) * 100))
        const band = (lo, hi, c) => `<div class="bsband ${c}" style="left:${pc(lo)}%;width:${pc(hi) - pc(lo)}%"></div>`
        const pts = r => r.points == null ? null : Number(r.points), cls = p => p == null ? '' : p >= 1 ? 'right' : p > 0 ? 'half' : 'wrong'
        const has = r => r.final != null && r.final[0] != null && r.final[0] !== ''
        return `<p class="sub">${esc(qtitle(d))}</p><div class="facit">${esc(sldFmt(d.layout, f))}</div>
          <div class="bsld">${band(f - y, f + y, 'y')}${band(f - g, f + g, 'g')}<div class="bsf" style="left:${pc(f)}%"></div>
            ${d.rows.filter(has).map((r, i) => `<div class="bsm ${cls(pts(r))}" style="left:${pc(r.final[0])}%;--k:${i % 3};animation-delay:${0.8 + i * 0.6}s"><span>${esc(r.team)}</span></div>`).join('')}</div>
          <div class="bsends"><span>${esc(sldFmt(d.layout, sl.min))}</span><span>${esc(sldFmt(d.layout, sl.max))}</span></div>
          ${d.rows.map((r, i) => { const p = pts(r)
            return `<div class="ra ${cls(p)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${has(r) ? esc(sldFmt(d.layout, r.final[0])) : 'Blankt'}</span><b>${p == null ? '' : (p >= 1 ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}`
      }
      // Kasta in: facit ett i taget, med flaggorna på lagen som hade just det. Sedan lagens poäng, och fanfar vid jackpot.
      if (d.layout?.brain) {
        const facit = d.facit || [], N = facit.length, bonus = brainBonus(d.layout), per = N > 12 ? 0.5 : 0.8
        const got = d.rows.map(r => brainMatch((r.final || []).filter(x => String(x).trim()), facit).hits)
        const tEnd = 0.8 + N * per + 0.4
        const pts = r => r.points == null ? null : Number(r.points)
        const jack = r => { const p = pts(r); return p != null && p > 0 && p >= N + bonus }
        const cls = p => p == null ? '' : p >= N ? 'right' : p > 0 ? 'half' : 'wrong'
        const first = d.rows.findIndex(jack)
        if (first >= 0) jackAt = tEnd + first * 0.6
        return `<div class="brainrev"><p class="sub">${esc(qtitle(d))}</p>
          <ol class="bfacit${N > 12 ? ' c3' : N > 4 ? ' c2' : ''}">${facit.map((f, j) => `<li style="animation-delay:${0.8 + j * per}s"><span>${esc(f)}</span><span class="bwho">${d.rows.filter((_, i) => got[i][j] >= 0).map(r => tf(r.team, 'fchip')).join('')}</span></li>`).join('')}</ol>
          ${d.rows.map((r, i) => { const p = pts(r), has = (r.final || []).some(x => String(x).trim())
            return `<div class="ra ${cls(p)}${jack(r) ? ' jack' : ''}" style="animation-delay:${tEnd + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${!has ? 'Blankt' : jack(r) ? '🎉 JACKPOT! Alla rätt' : p == null ? '' : `${fx(Math.min(p, N))} av ${N} rätt`}</span><b>${p == null ? '' : (p >= N ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}
          ${first >= 0 ? `<div class="confetti jackconf">${confettiHTML(jackAt)}</div>` : ''}</div>`
      }
      // Snabbhetsfrågan: facit, och lagen i den ordning de drog i spaken, med tid och rätt/fel
      if (d.layout?.buzz) {
        const bq = findRevealed(buzzQs, d), queue = bq ? queueOf(B, bq.id) : []
        const pos = r => queue.findIndex(x => x.team_id === r.team_id)
        const rows = [...d.rows].sort((a, b) => (pos(a) < 0 ? 99 : pos(a)) - (pos(b) < 0 ? 99 : pos(b)))
        const pts = r => r.points == null ? null : Number(r.points), cls = p => p == null ? '' : p >= (Number(d.layout.buzz.pts) || 1) ? 'right' : p > 0 ? 'half' : 'wrong'
        return `<p class="sub">${esc(qtitle(d))}</p>${d.facit?.[0] ? `<div class="facit">${esc(mainOf(d.facit[0]))}</div>` : ''}
          ${rows.map((r, i) => { const p = pts(r), k = pos(r), m = queue[k]
            return `<div class="ra ${cls(p)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${m ? `⚡ ${k + 1}:${k < 2 ? 'a' : 'e'} · ${fmtMs(m.ms)}${m.result === 'right' ? ' · Rätt' : m.result === 'wrong' ? ' · Fel' : ''}` : 'Drog inte'}${d.layout.buzz.mode === 'write' && r.final?.[0] ? ` · ”${esc(r.final[0])}”` : ''}</span><b>${p == null ? '' : (p >= (Number(d.layout.buzz.pts) || 1) ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}`
      }
      // Trappan: facit (och den skarpa bilden), och för varje lag när det låste
      if (d.layout?.trap) {
        // Först nerför trappan igen: ledtråden och lagen som låste där. Svaret och poängen kommer sist.
        if (d.step) {
          const locks = d.rows.filter(r => String(r.final?.[0] || '').trim() && Number(r.final[1]) <= d.step).map(r => ({ team_id: r.team_id, step: Number(r.final[1]) }))
          return `<p class="sub">${esc(qtitle(d))}</p><div class="trwalk${d.newLine ? '' : ' still'}">${trapHTML({ ...d.layout.trap, step: d.step, clues: d.facit.slice(1, d.step + 1), locks, flag: id => tf(d.rows.find(r => r.team_id === id).team, 'fchip') })}</div>`
        }
        const pts = r => r.points == null ? null : Number(r.points), has = r => String(r.final?.[0] || '').trim()
        const cls = r => { const p = pts(r); return p == null ? '' : p >= trapFull(d, r.final) ? 'right' : p > 0 ? 'half' : 'wrong' }
        const img = d.layout.trap.mode === 'img' && /^https:\/\//.test(d.facit?.at(-1)?.i || '') ? d.facit.at(-1).i : ''
        return `<p class="sub">${esc(qtitle(d))}</p><div class="trev${img ? ' pic' : ''}">${img ? `<img src="${esc(img)}" alt="">` : ''}<div><div class="facit">${esc(mainOf(d.facit?.[0]) || '')}</div>
          ${d.rows.map((r, i) => { const p = pts(r)
            return `<div class="ra ${cls(r)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${has(r) ? `${esc(r.final[0])}<small>låste på ${trapFull(d, r.final)} p</small>` : 'Blankt'}</span><b>${p == null ? '' : (p > 0 && cls(r) === 'right' ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}</div></div>`
      }
      // Segment: facit som en numrerad lista, och för lagen bara hur många rutor de fick rätt
      if (d.layout) {
        const pts = r => r.points == null ? null : Number(r.points)
        const cls = p => p == null ? '' : p >= max ? 'right' : p > 0 ? 'half' : 'wrong'
        return `<p class="sub">${esc(qtitle(d))}</p>
          <ol class="segfacit c${(d.facit || []).length > (d.layout.order ? 5 : 10) ? 2 : 1}">${lines(d.layout, d.facit).map(l => `<li>${esc(l)}</li>`).join('')}</ol>
          ${d.rows.map((r, i) => { const p = pts(r)
            return `<div class="ra ${cls(p)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${r.final == null || !r.final.some(Boolean) ? 'Blankt' : p == null ? '' : `${fx(p)} av ${max} ${d.layout.order ? 'på rätt plats' : 'rätt'}`}</span><b>${p == null ? '' : (p >= max ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}`
      }
      const facit = d.kind === 'mc' ? d.facit : (d.facit || []).map(mainOf).join(' · ')
      const ans = f => f == null ? 'Blankt' : d.kind === 'mc' ? f : f.filter(Boolean).join(' · ') || 'Blankt'
      const cls = p => p == null ? '' : p >= max ? 'right' : p > 0 ? 'half' : 'wrong'
      return `<p class="sub">${esc(qtitle(d))}</p>${facit ? `<div class="facit">${esc(facit)}</div>` : ''}
        ${d.rows.map((r, i) => { const p = r.points == null ? null : Number(r.points)
          return `<div class="ra ${cls(p)}" style="animation-delay:${0.8 + i * 0.6}s"><b>${tf(r.team)}${esc(r.team)}</b><span>${esc(ans(r.final))}</span><b>${p == null ? '' : (p >= max ? '✓ ' : '') + fx(p) + ' p'}</b></div>` }).join('')}`
    }
    if (d.mode === 'podium') return podium(d.rows || [])
    if (d.mode === 'scores') {
      const mx = Math.max(1, ...d.rows.map(r => Number(r.points)))
      return `<h1>Ställning</h1>${d.rows.map((r, i) => `
        <div class="bar${i === 0 ? ' first' : ''}"><span>${tf(r.team, 'fstat wave')}${esc(r.team)}</span><div style="width:${Math.max(2, Number(r.points) / mx * 100)}%"></div><b>${fx(Number(r.points))}</b></div>`).join('')}`
    }
    return ''
  }

  let jackAt = null   // när fanfaren ska spelas (sekunder efter att avslöjandet ritats), eller null
  const confettiHTML = start => Array.from({ length: 90 }, (_, i) => {
    const c = ['#ffcf33', '#ffffff', '#ff5c7a', '#5fd39b', '#7ab8ff'][i % 5]
    return `<i style="left:${Math.random() * 100}%;background:${c};animation-delay:${start + Math.random() * 1.5}s;animation-duration:${3 + Math.random() * 3}s;transform:rotate(${Math.random() * 360}deg)"></i>`
  }).join('')

  // Prispallen: 3:e plats först, sedan 2:a, sedan trumvirvel och vinnaren med konfetti
  function podium(rows) {
    const place = r => 1 + rows.filter(x => Number(x.points) > Number(r.points)).length
    const slot = (r, cls, delay) => r ? `
      <div class="pl ${cls}" style="--d:${delay}s">
        <div class="pname"><div class="pflag">${tf(r.team, 'fpod wave')}<span class="medal">${['🥇', '🥈', '🥉'][place(r) - 1] || ''}</span></div>${esc(r.team)}<small>${fx(Number(r.points))} poäng</small></div>
        <div class="block"><span>${place(r)}</span></div></div>` : '<div class="pl empty"></div>'
    const confetti = Array.from({ length: 90 }, (_, i) => {
      const c = ['#ffcf33', '#ffffff', '#ff5c7a', '#5fd39b', '#7ab8ff'][i % 5]
      return `<i style="left:${Math.random() * 100}%;background:${c};animation-delay:${8 + Math.random() * 2.5}s;animation-duration:${3 + Math.random() * 3}s;transform:rotate(${Math.random() * 360}deg)"></i>`
    }).join('')
    const rest = rows.slice(3)
    return `<div class="podium">
      <h1 class="ptitle">Kvällens vinnare</h1>
      <p class="drum">Och vinnaren är…</p>
      <div class="stands">${slot(rows[1], 'p2', 3.5)}${slot(rows[0], 'p1', 8)}${slot(rows[2], 'p3', 1)}</div>
      ${rest.length ? `<p class="prest">${rest.map(r => `${place(r)}. ${tf(r.team, 'frest')}${esc(r.team)} · ${fx(Number(r.points))} p`).join(' &nbsp; ')}</p>` : ''}
      <div class="confetti">${confetti}</div></div>`
  }

  // ---------- Satsa ----------
  // Medan lagen satsar visar slajden bara kategorin. Längst ner står taket och hur många lag som har börjat.
  const betbox = document.createElement('div'); betbox.id = 'betbox'; betbox.hidden = true
  document.body.append(betbox)
  async function drawBet(d) {
    const b = d.mode === 'slide' && isBetting(d) ? d.bet : null
    if (!b) { betbox.hidden = true; return }
    const x = (await fetchBets(d.quiz_id))?.find(x => x.id === b.q)
    if (shown !== d) return   // slajden har bytts under tiden
    betbox.hidden = false
    const html = `<b>Hur mycket vågar ni satsa?</b><span>Högst ${b.max} p${x?.teams ? `. ${x.n} av ${x.teams} lag är igång` : ''}</span>`
    if (betbox.dataset.h !== html) { betbox.dataset.h = html; betbox.innerHTML = html }
  }

  // ---------- Snabbhetsfrågan ----------
  // När frågeslajden visas ligger spaken och kön längst ner på storbilden. Drar ett lag hörs lagets eget ljud
  // och flaggan sveper in stort mitt på skärmen, sedan glider den ner i kön.
  let shown = null, B = null, allQs = [], buzzQs = [], buzzTeams = [], qsAt = 0, seenBuzz = null, seenRes = null, seenFor = null
  const bbox = document.createElement('div'); bbox.id = 'buzzbox'; bbox.hidden = true
  const sweep = document.createElement('div'); sweep.id = 'buzzsweep'
  document.body.append(bbox, sweep)
  async function startBuzz() {
    listenBuzz(quizId, async () => { await loadBuzz(); drawBuzz() }, 'spak-storbild')
    await loadBuzz(); drawBuzz()
  }
  // Quizets frågor med sina löpande nummer
  async function loadQs(id) {
    // Frågorna och lagen hämtas om högst var 20:e sekund (de ändras sällan under kvällen)
    // Innehållet går att läsa först när rundan har öppnats. Saknas det för frågan som visas hämtas allt på nytt.
    const ref = shown?.mode === 'slide' ? shown.slide?.ref : null
    const now = ref?.q && allQs.find(x => ref.n ? x.nr === ref.n : x.r === ref.r && x.position === ref.q)
    if (Date.now() - qsAt > (shown?.mode === 'reveal' && allQs.some(x => x.label === undefined) || now && now.label === undefined ? 300 : 20000)) {
      qsAt = Date.now()
      const [r, slots, t] = await Promise.all([sb.from('rounds').select('id, position, title, status').eq('quiz_id', id), sb.rpc('question_slots', { p_quiz: id }), sb.from('teams').select('id, name, flag').eq('quiz_id', id).order('created_at')])
      const rs = r.data || [], q = rs.length ? await sb.from('questions').select('id, label, layout').in('round_id', rs.map(x => x.id)) : { data: [] }
      allQs = numberQuestions(rs, slots.data || []).map(x => ({ ...x, ...(q.data || []).find(y => y.id === x.id), r: rs.find(y => y.id === x.round_id)?.position }))
      buzzQs = allQs.filter(x => x.layout?.buzz)
      buzzTeams = t.data || buzzTeams
    }
  }
  async function loadBuzz() {
    await loadQs(quizId)
    const b = await fetchBuzz(quizId); if (b) B = b
  }
  const bName = id => buzzTeams.find(t => t.id === id)?.name || 'Ett lag'
  const bFlag = (id, cls) => { const t = buzzTeams.find(x => x.id === id); return t ? flagSVG(t.flag, t.name, cls) : '' }
  const bIdx = id => Math.max(0, buzzTeams.findIndex(t => t.id === id))
  function drawBuzz() {
    const ref = shown?.mode === 'slide' ? shown.slide?.ref : null
    const q = ref?.q ? buzzQs.find(x => ref.n ? x.nr === ref.n : x.r === ref.r && x.position === ref.q) : null
    if (!q) { bbox.hidden = true; seenFor = null; return }
    const I = buzzInfo(B, q.id)
    // Nya drag och nya beslut sedan förra gången: ljud och svep. Första gången för en fråga spelas inget upp.
    const keys = new Set(I.queue.map(x => x.team_id)), res = new Set(I.queue.filter(x => x.result).map(x => x.team_id + x.result))
    if (seenFor !== q.id) { seenFor = q.id; seenBuzz = keys; seenRes = res }
    const fresh = I.queue.filter(x => !seenBuzz.has(x.team_id)), freshRes = I.queue.filter(x => x.result && !seenRes.has(x.team_id + x.result))
    seenBuzz = keys; seenRes = res
    fresh.forEach(x => sweepQ.push(x)); runSweeps()
    freshRes.forEach(x => { if (x.result === 'right') { if (!fanfare()) needSound() } else if (!wrongBuzz()) needSound() })
    const pos = x => I.queue.indexOf(x) + 1
    const line = I.right ? `<div class="bzline right">✅ Rätt! <b>${esc(bName(I.right.team_id))}</b> tar poängen</div>`
      : I.turn && I.last?.result === 'wrong' ? `<div class="bzline wrong">❌ Fel! Nästa på tur: ${bFlag(I.turn.team_id, 'fchip')}<b>${esc(bName(I.turn.team_id))}</b></div>`
      : I.turn ? `<div class="bzline turn">👉 ${bFlag(I.turn.team_id, 'fchip')}<b>${esc(bName(I.turn.team_id))}</b> svarar</div>`
      : I.queue.length ? '<div class="bzline wrong">❌ Fel! Spaken är fri för resten av lagen</div>'
      : I.open ? '<div class="bzline free">⚡ SPAKEN ÄR FRI!</div>' : '<div class="bzline lock">🔒 Spaken släpps snart</div>'
    bbox.hidden = false
    bbox.className = I.open && !I.queue.length ? 'free' : ''
    bbox.innerHTML = `${line}${I.queue.length ? `<ol>${I.queue.map(x => `<li class="${x === I.turn ? 'turn' : ''}${x.result ? ' ' + x.result : ''}${fresh.includes(x) ? ' new' : ''}">
      <span class="bzn">${pos(x)}</span>${bFlag(x.team_id, 'fchip')}<span class="bzt">${esc(bName(x.team_id))}</span><span class="bzms">${fmtMs(x.ms)}</span><span class="bzres">${x.result === 'right' ? '✅' : x.result === 'wrong' ? '❌' : ''}</span></li>`).join('')}</ol>` : ''}`
  }
  // ---------- Trappan ----------
  // Stegen med lagens flaggor och ledtråden ligger på slajden. Här fylls de i när värdarna visar nästa ledtråd
  // eller när ett lag låser, utan att resten av slajden ritas om.
  let T = null, trapNr = 0
  const hasTrap = s => (s?.items || []).some(it => it.trap)
  const shownQ = () => { const ref = shown?.mode === 'slide' ? shown.slide?.ref : null; return ref?.q ? allQs.find(x => ref.n ? x.nr === ref.n : x.r === ref.r && x.position === ref.q) : null }
  async function loadTrap() { const nr = ++trapNr, t = await fetchTrap(quizId); if (t && nr === trapNr) T = t }
  function startTrap() {
    listenTrap(quizId, async () => { if (hasTrap(shown?.slide)) { await loadQs(quizId); await loadTrap(); drawTrap() } }, 'trappa-storbild')
    Promise.all([loadQs(quizId), loadTrap()]).then(drawTrap)   // också när storbilden laddas om mitt i en trappa
  }
  function drawTrap() {
    const q = hasTrap(shown?.slide) && shownQ()
    if (q?.layout?.trap && T) fillTrap(app, trapView(q, T, id => bFlag(id, 'fchip')))
  }
  // Flaggan sveper in stort mitt på skärmen och tonar sedan bort mot kön. Drar flera lag nästan samtidigt
  // kommer de en i taget: den snabbaste får längst tid, de andra går lite fortare.
  const sweepQ = []
  let sweeping = false
  function runSweeps() {
    if (sweeping || !sweepQ.length) return
    sweeping = true
    const x = sweepQ.shift(), len = sweepQ.length ? 1500 : 2400
    if (!teamSound(bIdx(x.team_id))) needSound()
    const el = document.createElement('div'); el.className = 'bzsweep'; el.style.animationDuration = len + 'ms'
    el.innerHTML = `${bFlag(x.team_id, 'fsweep')}<div class="bzsname">${esc(bName(x.team_id))}</div><div class="bzsms">${fmtMs(x.ms)}</div>`
    sweep.append(el)
    setTimeout(() => { el.remove(); sweeping = false; runSweeps() }, len)
  }

  // ---------- Bonuspoäng ----------
  // När värdarna ger en bonus visas lagets flagga stort med en fanfar, ovanpå det som råkar visas.
  // Ett tryck kan gälla flera lag. Ångrar värdarna medan den syns försvinner den direkt.
  const bonusEl = document.createElement('div'); bonusEl.id = 'bonusbox'; document.body.append(bonusEl)
  const bonusQ = []
  let bonusSeen = null, bonusNow = null, bonusT = null, bonusNr = 0
  async function loadBonus(id) {
    const nr = ++bonusNr
    const { data } = await sb.from('bonuses').select('batch, team_id, points, at').eq('quiz_id', id).order('at')
    if (!data || nr !== bonusNr) return
    const batches = new Set(data.map(b => b.batch))
    // Det som redan var utdelat när storbilden öppnades firas inte en gång till
    const fresh = bonusSeen ? [...batches].filter(b => !bonusSeen.has(b)) : []
    bonusSeen = batches
    if (bonusNow && !batches.has(bonusNow)) endBonus()
    for (let i = bonusQ.length - 1; i >= 0; i--) if (!batches.has(bonusQ[i].batch)) bonusQ.splice(i, 1)
    if (!fresh.length) return
    const { data: teams } = await sb.from('teams').select('id, name, flag').eq('quiz_id', id).order('created_at')
    for (const batch of fresh) {
      const list = data.filter(b => b.batch === batch)
      bonusQ.push({ batch, points: Number(list[0].points), teams: list.map(b => (teams || []).find(t => t.id === b.team_id)).filter(Boolean) })
    }
    runBonus()
  }
  function runBonus() {
    if (bonusNow || !bonusQ.length) return
    const x = bonusQ.shift(); if (!x.teams.length || !bonusSeen.has(x.batch)) return runBonus()
    bonusNow = x.batch
    const names = x.teams.map(t => esc(t.name)), who = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} och ${names.at(-1)}`
    bonusEl.innerHTML = `<div class="bonus n${Math.min(x.teams.length, 5)}"><div class="bflags">${x.teams.map(t => flagSVG(t.flag, t.name, 'fsweep wave')).join('')}</div>
      <p class="bplus">+${fx(x.points)} bonus</p><p class="bto">till ${who}!</p></div><div class="confetti">${confettiHTML(0.2)}</div>`
    if (!fanfare()) needSound()
    bonusT = setTimeout(endBonus, 5000)
  }
  function endBonus() { clearTimeout(bonusT); bonusEl.innerHTML = ''; bonusNow = null; runBonus() }

  // ---------- Timern ----------
  // Stor nedräkning i hörnet. De sista tio sekunderna blir den röd och pulserar.
  // När tiden är slut slår skeppsklockan två slag och "Tiden är ute!" syns en stund.
  const tbox = document.createElement('div'); tbox.id = 'bigtimer'; tbox.hidden = true
  document.body.append(tbox)
  let timers = [], toff = 0, seen = new Set(), rung = new Set(), doneUntil = 0, busy = false
  async function loadTimers(id) {
    if (busy) return
    busy = true
    try { const t = await fetchTimers(id); if (t) { timers = t.list; toff = t.off } } finally { busy = false }
    tick()
  }
  const ring = q => { if (rung.has(q)) return; rung.add(q); doneUntil = Date.now() + 5000; if (!shipBell()) needSound() }
  function tick() {
    const live = timers.filter(t => ['run', 'pause'].includes(timerState(t)))
    live.forEach(t => { seen.add(t.q); if (secsLeft(t, toff) > 1) rung.delete(t.q) })   // samma fråga igen efter Nollställ
    // Den timer som tar slut först visas
    const t = live.sort((a, b) => secsLeft(a, toff) - secsLeft(b, toff))[0]
    for (const x of timers) if (seen.has(x.q) && (timerState(x) === 'done' || (timerState(x) === 'run' && secsLeft(x, toff) <= 0))) ring(x.q)
    const hide = mode === 'podium' || mode === 'camera' || mode === 'lobby'
    if (t && !(timerState(t) === 'run' && secsLeft(t, toff) <= 0) && !hide) {
      const left = secsLeft(t, toff), run = timerState(t) === 'run'
      tbox.hidden = false; tbox.className = `${run && left <= 10 ? 'low' : ''}${run ? '' : ' paused'}`
      tbox.innerHTML = `<span>${run ? '⏱' : '⏸'}</span><b>${fmtSecs(left)}</b>`
      tbox.style.setProperty('--p', t.total ? Math.max(0, Math.min(1, left / t.total)) : 1)
    } else if (Date.now() < doneUntil && !hide) {
      tbox.hidden = false; tbox.className = 'out'; tbox.innerHTML = '<b>Tiden är ute!</b>'
    } else tbox.hidden = true
    // Tiden har tagit slut här: be databasen låsa frågan direkt (den gör det också av sig själv)
    if (timers.some(x => timerState(x) === 'run' && secsLeft(x, toff) <= 0) && quizId && !busy) loadTimers(quizId)
  }
  setInterval(tick, 200)
  // Ljud får bara spela efter ett klick i fönstret (samma klick som ger helskärm räcker)
  addEventListener('pointerdown', unlockAudio); addEventListener('keydown', unlockAudio)
  function needSound() {
    if (cast || document.querySelector('.clickhint')) return
    const h = document.createElement('div'); h.className = 'clickhint'
    h.textContent = 'Klicka en gång på storbilden så att skeppsklockan hörs'
    document.body.append(h)
    document.addEventListener('pointerdown', () => h.remove(), { once: true })
    document.addEventListener('keydown', () => h.remove(), { once: true })
  }

  // Live när värdarna byter läge, plus en koll var 3:e sekund för lagens status
  function listen() {
    sb.channel('storbild')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quizzes', filter: `id=eq.${quizId}` }, p => { rx?.set(p.new?.reactions_on); if (p.new && 'test_mode' in p.new) setTest(p.new.test_mode); refresh() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teams', filter: `quiz_id=eq.${quizId}` }, () => { if (mode === 'lobby') refresh() })
      .subscribe()
  }
  await wheelFont()
  await refresh()
  setInterval(refresh, 3000)
}
