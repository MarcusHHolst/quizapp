// Presentationsredigeraren: här byggs hela quizet, både slajdarna och frågorna.
// Ungefär som Google Slides: en smal rad högst upp, verktygen som ikoner på en rad, slajdarna till vänster
// och den valda slajden stort i mitten. Panelen till höger följer det du har markerat (#ipanel). Är inget
// markerat visar den vad slajden är: en vanlig slajd, en fråga eller en rundstart (#panel).
// Frågorna sparas automatiskt in i quizet, så rättning och ställning fungerar som förut.
import { BET_MAX, BET_START, canBet, betPickHTML, EMPTY_BET } from './bet.js'
import './lag.css'
import { esc, toast, call, nice } from './ui.js'
import { snapshot, diffOps, applyOps, mergeSlide, lineAt, pastLine, putLine } from './deckops.js'
import { createCollab } from './collab.js'
import { issues, check, clean } from './editor.js'
import { toSave } from './quizformat.js'
import { MC_MAX, LETTERS, mcRows, setRows } from './mc.js'
import { createFacitList } from './facitlist.js'
import { WHEEL_MIN, WHEEL_MAX, WHEEL_TITLE, PALETTES, paintFields, newField, wheelOf, wheelCard, wheelFont } from './wheel.js'
import { POLL_MIN, POLL_MAX, POLL_Q, WISH_MAX, ALT_LEN, pollOf, blankPoll, newAlt, pollColor, pollCard, linkedPoll, wheelAfter } from './poll.js'
import { TRAP_MODES, TRAP_MIN, TRAP_MAX, trapN, trapPts, trapDraft, trapCard, blurSteps } from './trap.js'
import { pairBoard, EMPTY_PAIR, PAIR_MIN, PAIR_MAX, FAKE_MAX } from './pair.js'
import { cardHTML, optsHTML, ordHTML, sldHTML, pinHTML, pinBoardHTML, EMPTY_TEXT, EMPTY_TRAP, EMPTY_MC, EMPTY_ORD, EMPTY_SLD, EMPTY_PIN, EMPTY_BRAIN, brainListHTML, leverHTML } from './qcards.js'
import { sldFmt } from './grade.js'
import { stripNo } from './numbers.js'
import { SHAPES, MASKS, SW, SH, shapeItem } from './shapes.js'
import { rad, toBox, turn, normDeg, bounds, snapTargets, nearest, onLines, resize, lineEnds, lineFrom, CROP0, cropRect, cropFrom, cropFrame, fitBox, squareBox } from './geom.js'
import { FMT, baseOf, setRuns, retext, format, formatAt, wordAt, readDOM, rangeIn } from './richtext.js'
import { ic, ib, tooltips } from './icons.js'
import { GRAD, hexOf, twin, paintOf, deckColors, colorPop, widthRow, shapeGrid } from './toolbar.js'
import { uploadMedia, loadImage, kindOfFile, MAX_MB } from './media.js'
import { createLibrary } from './library.js'
import { createGifs } from './gifs.js'
import { createTimeline } from './timeline.js'
import { animOf, prune, copyLayers } from './anim.js'
import './redigera.css'
import { EMOJI, FONTS, TRANSITIONS, slideHTML, textBody, showSlideIn, slideExtra, blankSlide, wheelItem, pollItem, blankQ, QTYPES, TF, segFix, deckToQuiz, SEG_MAX_ROWS, SEG_MAX_COLS, ORD_MAX, BRAIN_MAX, ALT_MAX, altList, altAdd, altDel, textItem, setKind, placeOptions, applyBinds, quizFromDeck, settle, slidesFromQuiz, parseVideoLink, videoItem, uid, DEFAULT_BG } from './slides.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const round = v => Math.round(v * 100) / 100
const kindOf = s => s?.kind || 'slide'
const KINDS = [['slide', 'Slajd'], ['question', 'Fråga'], ['round', 'Runda'], ['moment', 'Moment'], ['asikt', 'Åsikter']]
// Slajdens typ i redigeraren. Snurrhjulet och åsikterna är vanliga slajder med en särskild sak på.
const typeOf = s => kindOf(s) !== 'slide' ? kindOf(s) : wheelOf(s) ? 'moment' : pollOf(s) ? 'asikt' : 'slide'

export async function presenterView(app, quiz, user) {
  document.body.classList.add('pres')
  const back = '/?vard'
  let [deck, src] = await Promise.all([call('get_presentation', { p_quiz: quiz.id }), call('quiz_source', { p_quiz: quiz.id })])
  if (!Array.isArray(deck?.slides)) deck = { slides: [] }
  deck.slides.forEach(s => { s.kind ||= 'slide'; s.items ||= [] })
  // Ögonblicksbilden av det som finns i databasen. Allt som skiljer sig från den sparas.
  let shadow = snapshot(deck)
  // Varje text och bild får ett id, så två värdar kan peka på samma sak
  deck.slides.forEach(s => s.items.forEach((it, k) => { it.id ||= `${s.id}-${k}` }))
  const started = src.some(r => r.status !== 'draft')   // quizet har börjat: frågorna är låsta
  const oldCount = src.reduce((n, r) => n + r.questions.length, 0)
  let synced = JSON.stringify(toSave(clean(src.map(r => ({ title: r.title, questions: r.questions.map(q => ({ ...q, label: stripNo(q.label) })) })))))
  let cur = 0, multi = new Set(), anchor = null, sels = [], cropping = null, editing = false, askImport = null
  const history = [], future = []
  quizFromDeck(deck); applyBinds(deck)
  let bshadow = snapshot(deck)   // det som senast skickades direkt till de andra värdarna

  app.innerHTML = `
    <div class="etop" id="etop">
      <a class="logo" href="${back}" title="Till Mina quiz">${ic('prev')}<b>Quiz<span>ahoy</span></b></a>
      <input id="qtitle" value="${esc(quiz.title)}" title="Quizets namn" aria-label="Quizets namn" maxlength="80">
      <input id="qdate" type="date" value="${esc(quiz.quiz_date || '')}" title="Datum" aria-label="Datum">
      <span class="esaved"><span id="who" class="who"></span><span id="saved" role="status">Allt är sparat</span></span>
      ${ib('undo', 'undo', 'Ångra (Ctrl+Z)')}${ib('redo', 'redo', 'Gör om (Ctrl+Y)')}
      <button data-a="facit" title="Alla frågor och facit i en lista">${ic('list')}<span>Facit</span></button>
      <button data-a="ready">Redo för kvällen?<span class="cnt" id="rcount" hidden></span></button>
      <a class="erun" id="run" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}">Kör quiz</a>
    </div>
    ${started ? `<div class="elock">${ic('lock')}<p><b>Frågorna är låsta, för quizet har börjat.</b> Text, bilder, utseende och vanliga slajdar går fortfarande att ändra. Har ni bara testkört kan ni nollställa svar och poäng, så låses allt upp.</p>
      <a href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}#nollstall">Nollställ i Kör quiz</a></div>` : ''}
    <div class="etools" id="tools" role="toolbar" aria-label="Verktyg"></div>
    <div class="ework">
      <aside class="eside" aria-label="Slajderna"><div class="thumbs" id="thumbs"></div><div id="slacts"></div></aside>
      <section class="emid" aria-label="Slajden"><div class="eshow"><div class="fit" id="fit"><div class="zview" id="zview"><div class="ed-stage" id="stage"></div></div></div><div class="phone" id="phone" hidden></div></div>
        <div id="tlsize" class="hgrip" role="separator" aria-orientation="horizontal" aria-controls="tl" aria-label="Höjd på tidslinjen" tabindex="0" title="Dra för att ändra höjden. Dubbelklicka för att återställa." hidden></div>
        <div class="eunder"><button id="tlrow" class="tlrow" data-a="t-row" aria-controls="tl" hidden></button>
          <div id="zoom" class="zoomer" role="group" aria-label="Zooma i redigeraren">${ib('zo', 'minus', 'Zooma ut (Ctrl och −)')}<button data-a="z1" title="Tillbaka till 100 % (Ctrl+0)" id="zpct">100 %</button>${ib('zi', 'plus', 'Zooma in (Ctrl och +)')}</div></div>
        <section id="tl" class="tl" aria-label="Tidslinjen" hidden></section>
        <div id="nsize" class="hgrip" role="separator" aria-orientation="horizontal" aria-controls="notes" aria-label="Höjd på anteckningarna" tabindex="0" title="Dra för att ändra höjden. Dubbelklicka för att återställa."></div>
        <textarea id="notes" rows="1" placeholder="Anteckningar till er, syns i Kör quiz" aria-label="Anteckningar till värden"></textarea></section>
      <aside class="qpanel" id="side"><div id="ipanel" hidden></div><div id="panel"></div><div id="alist" class="alist" hidden></div></aside>
    </div>
    <dialog class="edlg" id="edlg"></dialog><dialog class="edlg mlib" id="mlib" aria-label="Mediebiblioteket"></dialog><dialog class="edlg mlib" id="gifs" aria-label="Lägg till GIF"></dialog><dialog class="edlg fadlg" id="fadlg" aria-label="Frågor och facit"></dialog><div class="upl" id="upl" role="status" hidden></div>`
  const $ = id => document.getElementById(id)
  const slide = () => deck.slides[cur]
  tooltips()
  const tools = [$('tools'), $('ipanel')], inTools = el => el?.closest?.('#tools, #ipanel')
  const both = q => tools.flatMap(t => [...t.querySelectorAll(q)])
  // Kör quiz: spara det sista innan sidan byts
  $('run').addEventListener('click', async e => { if ((!dirty && !saving && !quizWait) || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); const to = e.currentTarget.href; await flush(); await syncQuiz(true); location.href = to })

  // Namn och datum sparas när du lämnar rutan
  const saveMeta = async () => {
    const t = $('qtitle').value.trim(); if (!t) { $('qtitle').value = quiz.title; return }
    if (t === quiz.title && ($('qdate').value || null) === (quiz.quiz_date || null)) return
    try { await call('update_quiz', { p_quiz: quiz.id, p_title: t, p_date: $('qdate').value || null }); quiz.title = t; quiz.quiz_date = $('qdate').value || null; toast('Namnet är sparat') } catch {}
  }
  $('qtitle').addEventListener('change', saveMeta); $('qdate').addEventListener('change', saveMeta)
  $('qtitle').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur() })
  // sels är platserna på det som är markerat. item() är det enda markerade, picks() allt som är markerat.
  const item = () => sels.length === 1 ? slide()?.items[sels[0]] : undefined
  const picks = () => sels.map(i => slide()?.items[i]).filter(Boolean)
  const free = () => picks().filter(it => !it.lock)
  // Allt som hör till samma grupp som sak nummer i. Är tidslinjen öppen följer också det som animeras tillsammans med den.
  const members = i => { const its = slide().items, g = its[i]?.group, l = tl.layerOf(its[i]?.id)
    return g || l ? its.flatMap((it, k) => k === i || (g && it.group === g) || (l && !it.lock && l.items.includes(it.id)) ? [k] : []) : [i] }
  const pick = list => { sels = [...new Set(list)].sort((a, b) => a - b); if (cropping && item()?.id !== cropping.id) cropping = null }

  // ---------- Spara ----------
  // Presentationen sparas efter en kort paus. Är frågorna kompletta sparas de också in i quizet.
  let saveT, dirty = false, saving = false, quizMsg = ''
  // Nya texter och bilder (eller kopior) får egna id:n
  function ensureIds() {
    for (const sl of deck.slides) { const seen = new Set(); for (const it of sl.items) { if (!it.id || seen.has(it.id)) it.id = uid(); seen.add(it.id) } }
  }
  function changed() {
    ensureIds(); quizFromDeck(deck); applyBinds(deck)
    dirty = true; $('saved').textContent = 'Sparar…'
    clearTimeout(saveT); saveT = setTimeout(save, 700)
    live(); drawStatus()
  }
  // Skicka ändringarna direkt till de andra värdarna, högst ungefär 8 gånger i sekunden
  let liveT = null
  function live() {
    if (liveT) return
    liveT = setTimeout(() => {
      liveT = null
      const ops = diffOps(bshadow, deck).map(o => o.op === 'slide' && bshadow.slides.has(o.slide.id) ? { ...o, prev: JSON.parse(bshadow.slides.get(o.slide.id)) } : o)
      bshadow = snapshot(deck); collab.sendOps(ops)
    }, 120)
  }
  // Spara i databasen: bara slajdarna som ändrats
  async function save() {
    if (saving) { clearTimeout(saveT); saveT = setTimeout(save, 300); return }
    saving = true; dirty = false
    try {
      const snap0 = snapshot(deck), ops = diffOps(shadow, deck)
      if (ops.length) await call('patch_presentation', { p_quiz: quiz.id, p_ops: ops })
      shadow = snap0
      quizWait = true; clearTimeout(quizT); quizT = setTimeout(syncQuiz, 2500)
      if (!dirty) $('saved').textContent = 'Allt är sparat ✓'
    } catch { dirty = true; $('saved').textContent = 'Kunde inte spara. Försöker igen…'; clearTimeout(saveT); saveT = setTimeout(save, 3000) }
    saving = false
    // Kom det något från den andra värden medan det sparades kan databasen ha en äldre version: spara den ihopslagna
    if (!dirty && diffOps(shadow, deck).length) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 700) }
    drawStatus()
  }
  // Frågorna sparas in i quizet när ingen har skrivit på en stund, så en halvskriven fråga inte hamnar där
  // quizWait: något kan vänta på att sparas in. now: på väg till Kör quiz, så det måste in direkt.
  let quizT, quizWait = false
  async function syncQuiz(now = false) {
    if (!deck.quizInSlides || started) return
    if (now) clearTimeout(quizT)
    else if (dirty || saving || typing()) { quizT = setTimeout(syncQuiz, 2000); return }
    const rounds = quizFromDeck(deck)
    quizWait = false
    if (check(rounds).length) return
    const json = JSON.stringify(toSave(clean(rounds)))
    if (json === synced) return
    try { await call('save_quiz', { p_quiz: quiz.id, p_rounds: JSON.parse(json) }); synced = json; drawStatus() } catch { quizWait = true; quizT = setTimeout(syncQuiz, 5000) }
  }
  async function flush() {
    clearTimeout(saveT)
    if (dirty && !saving) await save()
    for (let k = 0; saving && k < 100; k++) await new Promise(r => setTimeout(r, 100))
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault() })

  // Ångra: spara en kopia av allt innan varje ändring
  // Ångra gäller bara dina egna ändringar: när den andra värden ändrar en slajd uppdateras även kopiorna här
  function snap() { history.push(structuredClone(deck)); if (history.length > 60) history.shift(); future.length = 0; drawUndo() }
  function drawUndo() { app.querySelector('#etop [data-a=undo]').disabled = !history.length; app.querySelector('#etop [data-a=redo]').disabled = !future.length }
  function undo(redo) {
    const from = redo ? future : history, to = redo ? history : future, now = JSON.stringify(deck)
    while (from.length && JSON.stringify(from.at(-1)) === now) from.pop()   // steg där inget hann ändras
    drawUndo(); if (!from.length) return
    const was = tl.open ? picks().map(x => x.id) : []   // i tidslinjen behålls markeringen, så att man kan ångra flera steg i samma lager
    to.push(structuredClone(deck)); deck = from.pop(); drawUndo()
    cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sels = was.map(id => slide()?.items.findIndex(x => x.id === id)).filter(i => i >= 0)
    tl.halt(); changed(); drawAll()
  }
  // Gör en ändring: kopia för ångra, ändra, spara och rita om
  function edit(fn, what = 'all') {
    snap(); fn(); changed()
    if (what === 'stage') { drawStage(); drawThumb(cur); drawTools() } else drawAll()
  }

  // ---------- Rita ----------
  const kindBadge = s => (kindOf(s) === 'question' ? `<span class="tbadge q">${s.ref ? `${s.ref.g ? `R${s.ref.g} · ` : ''}F${s.ref.n}` : 'Fråga'}</span>`
    : kindOf(s) === 'round' ? `<span class="tbadge r">Runda ${s.ref?.g || ''}</span>` : wheelOf(s) ? '<span class="tbadge r">Moment</span>' : pollOf(s) ? '<span class="tbadge r">Åsikter</span>' : '')
  const extras = s => (s.audio?.length ? `<i title="${s.audio.length} ljudfil${s.audio.length > 1 ? 'er' : ''}">${ic('sound')}</i>` : '')
    + (kindOf(s) === 'question' && s.timer ? `<i title="Timer ${s.timer} sekunder">${ic('clock')}</i>` : '')
  // Animerade slajder: spelas av sig självt, eller hur många klick (delmoment) de har
  const animBadge = s => { const a = animOf(s), n = a?.stops.length; return a ? `<span class="tbadge an" title="${n ? `Animerad, ${n} klick` : 'Animerad, spelas av sig självt'}">${ic('ani')}${n || 'auto'}</span>` : '' }
  const locked = s => started && kindOf(s) !== 'slide'
  // Slajdarna som knapparna under listan gäller: de markerade, annars den man är på
  const marked = () => { const m = deck.slides.filter(x => multi.has(x.id)); return m.length > 1 ? m : slide() ? [slide()] : [] }

  const thumbIn = (s, i) => `<span class="thn">${i + 1}<span class="thx">${extras(s)}</span></span><span class="tw">${kindBadge(s)}${slideHTML(s)}${animBadge(s)}</span>`
  // Linjen där rättningen börjar. Den går att dra, och säger till om någon fråga ligger efter den.
  function lineHTML() {
    const n = pastLine(deck).length
    return `<div class="gline${n ? ' bad' : ''}" draggable="true" title="Dra linjen dit rättningen ska börja"><span>Rättningen börjar${n ? `<small>${n === 1 ? 'En fråga ligger' : `${n} frågor ligger`} efter linjen</small>` : ''}</span>${ib('gloff', 'x', 'Ta bort linjen')}</div>`
  }
  let shown = null   // slajden som var vald när listan ritades senast
  function drawThumbs() {
    const m = marked(), many = m.length > 1
    const line = lineAt(deck)
    $('thumbs').innerHTML = deck.slides.map((s, i) => `<div class="th${i === cur ? ' on' : ''}${many && multi.has(s.id) ? ' pick' : ''}${kindOf(s) === 'question' && s.ref?.g ? ' in' : ''}" data-a="go" data-n="${i}" data-id="${esc(s.id)}" id="th-${i}" draggable="true">${thumbIn(s, i)}</div>${i === line ? lineHTML() : ''}`).join('')
    const lk = m.some(locked), no = !m.length, a = deck.slides.indexOf(m[0]), z = deck.slides.indexOf(m.at(-1)), of = many ? 'slajdarna' : 'slajden'
    $('slacts').innerHTML = `<div class="many">${many ? `<b>${m.length} slajdar markerade</b>` : ''}
        ${ib('up', 'up', `Flytta ${of} upp`, { off: no || lk || !a })}${ib('down', 'down', `Flytta ${of} ner`, { off: no || lk || z === deck.slides.length - 1 })}
        ${ib('dup', 'copy', `Kopiera ${of}`, { off: no || lk })}${ib('del', 'trash', `Ta bort ${of}`, { off: no || lk })}</div>
      <div class="adds">${[['question', 'Ny fråga'], ['slide', 'Slajd'], ['round', 'Runda'], ['moment', 'Moment'], ['asikt', 'Åsikter']].map(([v, l]) => `<button data-a="add" data-v="${v}"${v === 'moment' ? ' title="Snurrhjul"' : v === 'asikt' ? ' title="Omröstning eller önskelåda"' : ''} ${started && !plain(v) ? 'disabled title="Låst, för quizet har börjat"' : ''}>${l}</button>`).join('')}</div>`
    markThumbPeers(); markNeed()
    if (shown !== slide()?.id) { shown = slide()?.id; $(`th-${cur}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
  }
  function drawThumb(i) { const t = $(`th-${i}`); if (t) { t.innerHTML = thumbIn(deck.slides[i], i); markThumbPeers() } }

  let tlSlide = null   // slajden som tidslinjen visar
  function drawStage() {
    const s = slide()
    if (tlSlide !== s?.id) { tlSlide = s?.id; tl.entered() }
    if (!s) {
      $('stage').innerHTML = `<div class="pempty"><h2>Här bygger du quizet</h2>
        <p>Lägg till slajdar här eller nere till vänster. Frågorna numreras av sig själva. Hör några frågor ihop, till exempel en kakafoni, kan du lägga en rundstart före dem. ${oldCount && !deck.quizInSlides ? `Du kan också hämta in de ${oldCount} frågor som redan finns i quizet.` : ''}</p>
        <div class="row">${oldCount && !deck.quizInSlides ? `<button class="pri small" data-a="import">Hämta in quizets ${oldCount} frågor</button>` : `<button class="pri small" data-a="add" data-v="question" ${started ? 'disabled' : ''}>Ny fråga</button>`}
          <button class="sec" data-a="add" data-v="slide">Vanlig slajd</button></div></div>`
      drawPhone(); return
    }
    $('stage').innerHTML = slideHTML(s)
    $('stage').append(selLayer, peerLayer)
    tl.sync(); tl.pose()
    markLocks(); drawSel(); markPeers(); drawPhone()
  }
  const markLocks = () => slide().items.forEach((it, i) => { if (it.lock) elOf(i)?.classList.add('lockd') })
  const elOf = i => $('stage').querySelector(`.si[data-i="${i}"]`)

  // Rita om bara det som är markerat, medan man drar eller ändrar en färg. Bilder behålls så att de inte blinkar.
  const tmp = document.createElement('template')
  function morph(a, b) {
    if (a.nodeName !== b.nodeName || a.childNodes.length !== b.childNodes.length) { a.replaceWith(b); return }
    if (a.nodeType === 3) { a.data = b.data; return }
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name)
    for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value)
    const kids = [...b.childNodes]; [...a.childNodes].forEach((c, k) => morph(c, kids[k]))
  }
  function redraw() {
    tmp.innerHTML = slideHTML(slide())
    for (const i of sels) { const a = elOf(i), b = tmp.content.querySelector(`.si[data-i="${i}"]`); if (a && b) morph(a, b) }
    tl.pose(); markLocks(); drawSel()
  }

  // Ramen och handtagen runt det som är markerat, hjälplinjerna och rutan man drar för att markera flera.
  // De ligger i ett eget lager ovanpå slajden, så de syns även när saken sticker ut utanför kanten.
  const selLayer = document.createElement('div'); selLayer.className = 'sellayer'
  let guides = null, marquee = null
  const boxCSS = it => `left:${it.x}%;top:${it.y}%;width:${it.w}%;height:${it.h}%;${it.rot ? `transform:rotate(${it.rot}deg)` : ''}`
  const CURS = ['ew', 'nwse', 'ns', 'nesw']
  function handles(it) {
    const px = ($('stage').clientWidth || SW) / SW, b = toBox(it), W = b.w * px, H = b.h * px
    return [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].map(([x, y]) => {
      if ((!x && W < 60) || (!y && H < 44)) return ''   // små saker får bara hörnen, annars går de inte att ta tag i
      const c = CURS[((Math.round((Math.atan2(y, x) * 180 / Math.PI + (it.rot || 0)) / 45) % 4) + 4) % 4]
      return `<span class="hdl${x && y ? '' : ' side'}" data-h="${x},${y}" style="left:${50 + x * 50}%;top:${50 + y * 50}%;cursor:${c}-resize"></span>`
    }).join('')
  }
  function drawSel() {
    if (cropping && item()?.id !== cropping.id) cropping = null
    const its = picks(), one = item(), s = slide()
    if (!s) return
    let h = '', own = null
    if (editing) h = ''
    else if (!cropping && (own = tl.frame()) != null) h = own   // det markerade är animerat: tidslinjen ritar ramen
    else if (cropping && one?.crop) {
      const b = toBox(one), q = cropRect(b, one.crop, cropping.ratio)
      h = `<div class="gclip"><div class="sbox crop" style="${boxCSS(one)}"><img class="ghost" src="${esc(one.src)}" draggable="false" alt="" style="left:${q.x / b.w * 100}%;top:${q.y / b.h * 100}%;width:${q.w / b.w * 100}%;height:${q.h / b.h * 100}%"></div></div><div class="sbox crop" style="${boxCSS(one)}"><span class="cframe"></span>${handles(one)}</div>`
    } else {
      h = its.map(it => `<div class="sbox${it.lock ? ' lk' : ''}${it.shape === 'line' ? ' ln' : ''}" style="${boxCSS(tl.at(it))}">${it !== one || it.lock || tl.layerOf(it.id) ? '' : it.shape === 'line'
        ? '<span class="hdl" data-h="l0" style="left:0;top:50%;cursor:move"></span><span class="hdl" data-h="l1" style="left:100%;top:50%;cursor:move"></span>'
        : handles(it) + rotHandle(it)}${it.lock ? '<span class="lktag">🔒</span>' : ''}</div>`).join('')
      if (its.length > 1) { const b = bounds(its.map(tl.at)); h += `<div class="sall" style="left:${b.x / SW * 100}%;top:${b.y / SH * 100}%;width:${b.w / SW * 100}%;height:${b.h / SH * 100}%"></div>` }
    }
    if (guides) h += guides.xs.map(x => `<i class="gl v" style="left:${x / SW * 100}%"></i>`).join('') + guides.ys.map(y => `<i class="gl h" style="top:${y / SH * 100}%"></i>`).join('')
    if (marquee) h += `<div class="marq" style="left:${marquee.x / SW * 100}%;top:${marquee.y / SH * 100}%;width:${marquee.w / SW * 100}%;height:${marquee.h / SH * 100}%"></div>`
    selLayer.innerHTML = h
    announce()
  }
  // Rotationshandtaget sitter ovanför saken. Finns det ingen plats där hamnar det under, eller inuti.
  function rotHandle(it) {
    const px = ($('stage').clientWidth || SW) / SW, b = toBox(it), up = b.y * px, down = (SH - b.y - b.h) * px
    const at = it.rot || up > 34 ? 'top:-30px' : down > 34 ? 'bottom:-30px' : 'top:26px'
    return `<span class="hdl rot" data-h="rot" style="left:50%;${at}" title="Dra för att rotera">↻${drag?.mode === 'rot' ? `<b style="transform:rotate(${-(it.rot || 0)}deg)">${Math.round(it.rot || 0)}°</b>` : ''}</span>`
  }

  // 📱 Mobilvy: slajden och frågan som lagen ser dem i telefonen, ritade med samma kod som i telefonerna
  let mobile = localStorage.getItem('mobilvy') === '1'
  function drawPhone() {
    const el = $('phone'), s = slide()
    el.hidden = !mobile
    $('stage').closest('.eshow').classList.toggle('mob', mobile)
    if (!mobile) return
    let card = ''
    if (s && kindOf(s) === 'question' && s.q) {
      const d = s.q, q = { ...deckToQuiz(structuredClone(d)), id: 'pv' }
      q.options = q.options.filter(o => o.trim())
      card = cardHTML(q, d.bet ? d.bet.cat || 'Kategorin' : d.label || 'Frågan', s.ref?.n || ' ')
    }
    const wh = s && !card && wheelOf(s)
    if (wh) card = wheelCard(wh, { t: wh.f[0].t.trim() || 'Fält 1', c: wh.f[0].c })
    const po = s && !card && pollOf(s)
    if (po) card = pollCard(po, { open: true, mine: 0 })
    el.innerHTML = `<div class="phtop">Quiz<span>ahoy</span></div><div class="phbody">
        ${card && !slideExtra(s) ? '' : '<div class="mslide"></div>'}${card ||
        `<p class="mut phnote">${s ? (kindOf(s) === 'round' ? 'Rundstarten visas bara som bild. Frågorna dyker upp under bilden när ni öppnar rundan i Kör quiz.' : 'En vanlig slajd visas bara som bild i telefonen.') : ''}</p>`}
        ${card && s.ref?.g ? '<p class="mut phnote">Telefonen följer med storbilden och visar en fråga i taget. Rundans andra frågor ligger som rader under.</p>' : ''}</div>`
    if (el.querySelector('.mslide') && s) showSlideIn(el.querySelector('.mslide'), s, { animate: false, simple: true })
    if (card && !wh && !po) {
      const q = s.q
      if (q.bet) { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = betPickHTML(z, { votes: [], nameOf: () => '' }); $('s-pv').textContent = EMPTY_BET }
      else if (q.kind === 'live') { /* kortet är klart: inget att svara på förrän frågan skickas */ }
      else if (q.kind === 'pin') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = q.img ? pinHTML(z, [], { me: 'pv', nameOf: () => '', colorOf: () => '' }) : ''; $('s-pv').textContent = EMPTY_PIN; $('b-pv').innerHTML = '<button class="pri">➕ Lägg ett förslag</button>' }
      else if (q.kind === 'sld') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = sldHTML(z, [], { me: 'pv', nameOf: () => '', colorOf: () => '' }); $('s-pv').textContent = EMPTY_SLD; $('b-pv').innerHTML = '<button class="pri">➕ Lägg ett förslag</button>' }
      else if (q.kind === 'ord') { const z = deckToQuiz(structuredClone(q)); $('o-pv').innerHTML = ordHTML({ id: 'pv' }, z.options, false); $('s-pv').textContent = EMPTY_ORD }
      else if (q.kind === 'pair') {   // går att prova här, inget sparas
        const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }, vals = z.fields.map(() => '')
        if (z.fields.length) { const board = pairBoard($('o-pv'), z, { onSet: (i, v) => { vals.forEach((x, k) => { if (x === v) vals[k] = '' }); vals[i] = v; board.set({ vals }) }, onSel() {}, onDrag() {} }) }
        $('s-pv').textContent = EMPTY_PAIR; $('b-pv').innerHTML = '<button class="pri" type="button">Godkänn</button>'
      }
      else if (q.kind === 'buzz') { $('lv-pv').innerHTML = leverHTML({ qid: 'pv', state: 'ready', big: 'DRA!', msg: '⚡ <b>Spaken är fri!</b> Så här ser kaptenen den. Resten av laget ser den grå.' }); if (q.mode === 'write') $('s-pv').textContent = EMPTY_TEXT }
      else if (q.kind === 'brain') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = brainListHTML(z, [], [], { me: 'pv', nameOf: () => '' }); $('s-pv').textContent = EMPTY_BRAIN; $('b-pv').innerHTML = '<button class="sec">✋ Jag är klar</button>' }
      else if (q.kind === 'trap') { $('tp-pv').innerHTML = trapCard(trapDraft(q)); $('s-pv').textContent = EMPTY_TRAP; $('b-pv').innerHTML = `<button class="pri">Godkänn för ${trapPts(trapN(q), trapN(q))} p</button>` }
      else if (q.kind === 'text' || q.kind === 'seg') $('s-pv').textContent = EMPTY_TEXT
      else { $('o-pv').innerHTML = optsHTML({ ...deckToQuiz(structuredClone(q)), id: 'pv' }, [], null, () => ''); $('s-pv').textContent = q.multi ? '' : EMPTY_MC }
    }
  }
  // Testa knapparna i mobilvyn: bara här, inget sparas
  $('phone').addEventListener('click', e => {
    const m = e.target.closest('[data-act=up],[data-act=down]')
    if (m) {   // prova att sortera i mobilvyn
      const li = m.closest('.orditem'), list = li.parentElement
      if (m.dataset.act === 'up' && li.previousElementSibling) list.insertBefore(li, li.previousElementSibling)
      if (m.dataset.act === 'down' && li.nextElementSibling) list.insertBefore(li.nextElementSibling, li)
      ;[...list.children].forEach((r, k) => { r.querySelector('.ordn').textContent = k + 1; r.querySelectorAll('button').forEach(x => { x.disabled = x.dataset.act === 'up' ? !k : k === list.children.length - 1 }) })
      return
    }
    const b = e.target.closest('.opt'); if (!b) return
    const list = b.parentElement, q = slide()?.q
    if (!list.classList.contains('multi')) return list.querySelectorAll('.opt').forEach(o => o.classList.toggle('sel', o === b))
    const max = deckToQuiz(structuredClone(q)).layout.mc.pick
    if (max === 1) list.querySelectorAll('.opt').forEach(o => { if (o !== b) o.classList.remove('sel') })
    else if (max && !b.classList.contains('sel') && list.querySelectorAll('.sel').length >= max) return toast(`Ni får välja ${max}. Ta bort ett val först.`)
    b.classList.toggle('sel')
  })

  // ---------- Verktygsraden och panelen för det som är markerat ----------
  let pop = null, stop = 0   // vilken meny som är utfälld, och vilken av toningens två färger som ändras
  const popBtn = (key, name, opts, curV, icon = curV) => `<span class="popwrap">${ib('pop', icon, name, { v: key, attr: `aria-expanded="${pop === key}"` })}
      ${pop === key ? `<span class="popmenu">${opts.map(([v, l, t]) => t ? `<button class="ic" data-a="${key}" data-v="${v}" aria-pressed="${String(curV) === String(v)}">${t}</button>` : ib(key, v, l, { v, on: curV === v })).join('')}</span>` : ''}</span>`
  const gridBtn = (key, icon, name, act, kinds, v) => `<span class="popwrap">${ib('pop', icon, name, { v: key, attr: `aria-expanded="${pop === key}"` })}${pop === key ? shapeGrid(act, kinds, v) : ''}</span>`
  const sep = '<i class="sep"></i>'

  // Verktygen för texten, i en textruta eller en form
  const textTools = (it, colors, f = fmtNow(it)) => `
      <select data-f="font" class="fontsel" title="Typsnitt" aria-label="Typsnitt">${f.mixed.has('font') ? '<option value="" selected disabled>Flera</option>' : ''}${FONTS.map(n => `<option value="${n}" ${!f.mixed.has('font') && f.font === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
      ${ib('smaller', 'smaller', 'Mindre text')}<input type="number" class="szin" data-f="size" min="1" max="20" step="0.5" value="${f.mixed.has('size') ? '' : round(f.size)}" placeholder="–" aria-label="Textens storlek" title="Textens storlek">${ib('bigger', 'bigger', 'Större text')}
      ${[['bold', 'Fetstil (Ctrl+B)'], ['italic', 'Kursiv (Ctrl+I)'], ['underline', 'Understruken (Ctrl+U)'], ['strike', 'Överstruken']].map(([k, n]) => ib('tog', k, n, { v: k, on: f[k] && !f.mixed.has(k) })).join('')}
      ${colorPop({ key: 'color', label: 'Textfärg', of: f, open: pop === 'c-color', stop, colors, face: '<b>A</b>' })}
      ${popBtn('align', 'Justera i sidled', [['left', 'Vänster'], ['center', 'Centrera'], ['right', 'Höger']], it.align || 'center')}
      ${popBtn('valign', 'Justera i höjdled', [['top', 'Överst'], ['middle', 'Mitten'], ['bottom', 'Nederst']], it.valign || 'middle')}
      ${popBtn('lh', 'Radavstånd', [1, 1.15, 1.4, 1.7, 2].map(v => [v, '', String(v).replace('.', ',')]), Number(it.lh || 1.15), 'lh')}
      ${ib('tog', 'list', 'Punktlista', { v: 'list', on: !!it.list })}`
  function itemTools(it, colors) {
    if (it.wheel || it.poll) return ''   // fälten och färgerna ligger i panelen till höger
    if (it.type === 'text') return textTools(it, colors)
    if (it.type === 'shape') return it.shape === 'line' ? ib('tog', 'tip', 'Pilspets', { v: 'tip', on: !!it.tip })
      : gridBtn('setshape', 'addshape', 'Byt form', 'setshape', MASKS, it.shape)
        + colorPop({ key: 'fill', label: 'Fyllning', of: it, fallback: '#ffcf33', open: pop === 'c-fill', stop, none: 'Ingen fyllning', colors, face: ic('fill') }) + (it.text || ed ? sep + textTools(it, colors) : '')
    if (it.type === 'image') return ib('swapimg', 'swap', 'Byt bild') + ib('crop', 'crop', 'Beskär (dubbelklicka på bilden)') + gridBtn('mask', 'mask', 'Klipp till en form', 'mask', MASKS, it.mask || 'rect')
      + (it.crop || it.mask ? ib('uncrop', 'whole', 'Visa hela bilden igen') : '')
    return ''   // videons inställningar ligger i panelen till höger
  }
  const cropTools = it => `<label class="rg zoom">Zooma <input type="range" min="1" max="5" step="0.01" data-f="z" value="${it.crop.z}"></label>${gridBtn('mask', 'mask', 'Klipp till en form', 'mask', MASKS, it.mask || 'rect')}
      <button class="go" data-a="cropdone">${ic('ok')} Klar</button>`

  function drawBar() {
    const s = slide(), it = item(), its = picks(), colors = pop?.startsWith('c-') ? deckColors(deck, cur, recent) : [], lk = its.length && its.every(x => x.lock), off = !s
    const grouped = its.length > 1 && its.every(x => x.group && x.group === its[0].group)
    $('tools').innerHTML = `${ib('text', 'addtext', 'Lägg till text', { off })}${ib('img', 'addimg', 'Lägg till bild', { off })}${ib('gif', 'gif', 'Lägg till GIF', { off })}
      ${off ? ib('pop', 'addshape', 'Lägg till form', { off }) : gridBtn('shape', 'addshape', 'Lägg till form', 'shape', Object.keys(SHAPES))}${ib('aadd', 'sound', 'Lägg till ljud', { off })}
      ${ib('vadd', 'video', 'Lägg till video', { off })}${sep}
      ${off ? '' : `<span class="popwrap"><button class="anib${it && !lk && (it.type === 'text' || it.text) ? ' slim' : ''}" data-a="t-ani" title="${its.length ? 'Animera det markerade' : tl.open ? 'Stäng tidslinjen' : 'Animera det som ligger på slajden'}" aria-label="Animera" aria-expanded="${tl.open}">${ic('ani')}<span>Animera</span></button>${pop === 'ani' && its.length ? tl.menu() : ''}</span>${sep}`}
      ${off ? '' : cropping && it ? cropTools(it) : lk ? ib('lock', 'unlock', 'Lås upp') : its.length ? `${it ? itemTools(it, colors) : `<b class="cntsel">${its.length} markerade</b>${grouped ? ib('ungroup', 'ungroup', 'Dela upp gruppen (Ctrl+Skift+G)') : ib('group', 'group', 'Gruppera (Ctrl+G)')}`}
          ${it?.type === 'video' ? '' : sep}${ib('front', 'front', 'Lägg längst fram')}${ib('back', 'back', 'Lägg längst bak')}${ib('center', 'middleon', 'Centrera på slajden')}${ib('lock', 'lock', 'Lås, så att det inte följer med när ni drar i annat')}${ib('rm', 'trash', 'Ta bort (Delete)')}`
      : `${colorPop({ key: 'bg', label: 'Slajdens bakgrund', of: { ...s, bg: s.bg || DEFAULT_BG }, open: pop === 'c-bg', stop, colors, face: ic('fill') })}${ib('bgimg', 'bgimg', s.bgImage ? 'Byt bakgrundsbild' : 'Bakgrundsbild')}${s.bgImage ? ib('bgoff', 'bgoff', 'Ta bort bakgrundsbilden') : ''}`}
      <span class="last">${ib('mob', 'phone', 'Visa mobilen bredvid', { on: mobile })}<span class="popwrap">${ib('pop', 'help', 'Tips och kortkommandon', { v: 'tips', attr: `aria-expanded="${pop === 'tips'}"` })}${pop === 'tips' ? `<span class="popmenu tips">${[['Dubbelklicka', 'skriv i en text eller form, beskär en bild'], ['Markera några ord', 'ändra bara dem'], ['Ctrl-klicka, dra en ruta', 'markera flera saker, eller flera slajdar i listan'], ['Skift när du drar', 'rakt i sidled eller höjdled'], ['Alt när du drar', 'inga hjälplinjer'], ['Ctrl och + eller −', 'zooma slajden, Ctrl+0 går tillbaka'], ['Mellanslag och dra', 'flytta runt när du har zoomat in'], ['Högerklicka', 'fler val, och keyframes när tidslinjen är öppen'], ['J och K', 'förra och nästa keyframe'], ['Dra in eller klistra in', 'bilder, ljud, video och länkar'], ['Ctrl+Z, Ctrl+D', 'ångra, duplicera']].map(([a, b]) => `<span><b>${a}</b> ${b}</span>`).join('')}</span>` : ''}</span></span>`
  }

  // Panelen till höger när något är markerat: texten, rutan bakom, kanten och effekterna
  const NAMES = { label: 'Frågans text', nr: 'Frågans nummer', options: 'Alternativen', title: 'Rundans namn', trap: 'Trappan', wheel: 'Snurrhjulet', poll: 'Åsikterna' }
  let ipKey = ''
  function drawItem() {
    const s = slide(), its = askImport || item()?.wheel || item()?.poll ? [] : picks(), el = $('ipanel'), was = el.hidden, k = s ? `${s.id} ${its.map(x => x.id).join()}` : ''
    if (k !== ipKey) $('side').scrollTop = 0
    const same = k === ipKey; ipKey = k
    el.hidden = !its.length; $('panel').hidden = !!its.length
    if (!its.length) { el.innerHTML = ''; if (!was) drawPanel(); return }
    // Man skriver här just nu, eller drar i ett reglage
    if (same && (document.activeElement?.matches?.('#ipanel [data-tx]') || (toolsDown && document.activeElement?.matches?.('#ipanel [type=range]')))) return
    const it = item(), a = its[0], op = a.op ?? 100, colors = pop?.startsWith('c-') ? deckColors(deck, cur, recent) : [], line = it?.shape === 'line'
    const slider = (f, name, min, max, step, v, unit) => `<label class="rg">${name}<input type="range" min="${min}" max="${max}" step="${step}" data-f="${f}" value="${v}" aria-label="${name}"><input type="number" min="${min}" max="${max}" data-f="${f}" value="${v}" aria-label="${name}, ${unit === '%' ? 'procent' : 'grader'}"><span>${unit}</span></label>`
    const name = !it ? `${its.length} saker` : NAMES[it.bind] || { text: 'Text', image: 'Bild', video: 'Video', shape: SHAPES[it.shape]?.name || 'Form' }[it.type]
    let h = `<button class="linkb" data-a="desel">${ic('prev')} Till ${{ question: 'frågan', round: 'rundan' }[kindOf(s)] || 'slajden'}</button><h2>${name}</h2>`
    if (its.every(x => x.lock)) h += `<p class="mut">Låst, så att ${its.length > 1 ? 'de' : 'det'} inte följer med när ni drar i annat.</p><button class="b" data-a="lock">${ic('unlock')} Lås upp</button>`
    else if (cropping) h += '<p class="mut">Dra i bilden för att flytta den, och i kanterna för att beskära. Rulla för att zooma.</p>'
    else {
      const fixed = it?.bind === 'nr' || it?.bind === 'options' || it?.bind === 'trap', lk = it && locked(s) && ['label', 'title'].includes(it.bind)
      if (it && (it.type === 'text' || (it.type === 'shape' && !line))) h += fixed ? '<p class="mut">Fylls i av sig själv från frågan. Utseendet bestämmer ni.</p>'
        : `<section><h3>Texten</h3><textarea data-tx rows="2" aria-label="Texten" placeholder="Skriv här" ${lk ? 'disabled' : ''}>${esc(txOf(it))}</textarea>${it.bind === 'label' ? '<p class="mut">Samma text som i frågan, så den ändras i mobilerna också.</p>' : ''}</section>`
      const fitSeg = all => `<div class="seg">${[['contain', all], ['cover', 'Fyll rutan']].map(([v, l]) => `<button class="${(it.fit === 'cover') === (v === 'cover') ? 'on' : ''}" data-a="fit" data-v="${v}">${l}</button>`).join('')}</div>`
      if (it?.type === 'image' && !it.crop && !it.mask) h += `<section><h3>I rutan</h3>${fitSeg('Hela bilden')}</section>`
      if (it?.type === 'video') h += `<section><h3>Storlek</h3><button class="b" data-a="fillslide" ${fillsSlide(it) ? 'disabled' : ''}>Fyll${fillsSlide(it) ? 'er' : ''} hela slajden</button>${hasEdges(it) ? fitSeg('Hela videon') : ''}<p class="mut">${it.embed ? { youtube: 'YouTube', vimeo: 'Vimeo' }[it.embed.p] : 'Egen fil'}. Styrs från Kör quiz.</p></section>
        <section><h3>Uppspelning</h3><label class="chk"><input type="checkbox" data-autoplay ${it.autoplay ? 'checked' : ''}> Starta av sig själv när slajden visas</label>
          <label class="chk"><input type="checkbox" data-loop ${it.loop ? 'checked' : ''}> Spela om och om igen</label>${it.loop && it.embed?.p === 'youtube' ? '<p class="mut">YouTube kan blinka till mellan varven. En egen fil loopar mjukast.</p>' : ''}</section>`
      if (it?.type === 'text') h += `<section><h3>Ruta bakom texten</h3>${colorPop({ key: 'fill', label: it.fill ? 'Byt färg' : 'Lägg till', of: it, fallback: '#1a0d10', open: pop === 'c-fill', stop, none: it.fill ? 'Ta bort rutan' : '', colors })}</section>`
      if (it && it.type !== 'video') h += `<section><h3>${line ? 'Linjen' : 'Kant'}</h3><div class="ro">${widthRow(it.borderW, line)}${colorPop({ key: 'border', label: 'Färg', of: it.borderW ? it : {}, open: pop === 'c-border', colors })}</div></section>`
      const ani = tl.layer()   // animerat, med tidslinjen öppen: då ligger rotation och synlighet där
      h += `<section><h3>Effekter</h3>${it && !line && !ani ? slider('rot', 'Rotation', -180, 180, 1, Math.round(a.rot || 0), '°') : ''}${ani ? '' : slider('op', 'Synlighet', 5, 100, 5, op, '%')}<label class="chk"><input type="checkbox" data-fx="shadow" ${a.shadow ? 'checked' : ''}> Skugga</label></section>`
      if (ani) h = h.replace('</h2>', `</h2>${tl.panel()}`); else h += tl.panel()
    }
    el.innerHTML = h
    grow(el.querySelector('[data-tx]'))
  }
  const txOf = it => ed ? readDOM(ed.tx).text : it.bind === 'label' && slide().q ? slide().q.label : it.bind === 'title' ? slide().title || '' : it.text || ''
  const grow = (t, max = 220) => { if (t) { t.style.height = 'auto'; t.style.height = `${Math.min(max, t.scrollHeight + 4)}px` } }
  // Den utfällda rutan ligger fritt ovanpå allt, under sin knapp, och hålls innanför fönstret
  function placePop() {
    const m = both('.popmenu')[0]; if (!m) return
    const r = m.previousElementSibling.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight
    const below = r.bottom + h + 14 < innerHeight, beside = !below && r.left - w - 8 > 0   // får den inte plats under knappen läggs den bredvid
    m.style.left = `${Math.max(8, Math.min(beside ? r.left - w - 8 : r.left, document.documentElement.clientWidth - w - 8))}px`
    m.style.top = `${below ? r.bottom + 6 : Math.max(8, Math.min(innerHeight - h - 8, beside ? r.top : r.top - h - 6))}px`
  }
  function drawTools() { drawBar(); drawItem(); placePop(); tl.draw() }
  window.addEventListener('scroll', () => { if (pop) placePop() }, true)
  window.addEventListener('resize', () => { if (pop) placePop() })
  // Handtagen runt det markerade räknas i pixlar, så de ritas om när slajden byter storlek
  new ResizeObserver(() => { if (slide() && !drag) drawSel() }).observe($('stage'))
  // Klick bredvid slajden avmarkerar
  app.querySelector('.eshow').addEventListener('pointerdown', e => { if (sels.length && e.target.matches('.fit, .zview, .eshow')) desel() })
  function desel() { sels = []; cropping = null; pop = null; tl.pose(); drawSel(); drawTools() }

  // ---------- Tidslinjen (src/timeline.js) ----------
  const tl = createTimeline({
    root: $('tl'), grip: $('tlsize'), row: $('tlrow'), list: $('alist'), slide, toast, snap, changed,
    ids: () => picks().filter(x => !x.lock).map(x => x.id),
    select: ids => { pick(ids.map(id => slide().items.findIndex(x => x.id === id)).filter(i => i >= 0)); pop = null },
    stage: () => $('stage').querySelector('.stage'), blocked: () => editing || !!cropping,
    refresh: () => { drawStage(); drawTools(); drawThumb(cur) }, drawSel: () => drawSel(), drawStage: () => drawStage(),
    openMenu: () => { pop = 'ani'; drawTools() }, closeMenu: () => { pop = null },
    ctx: (e, html) => { closeCtx(); openCtx(e, html) }
  })

  // Panelen till höger när inget är markerat: vad slajden är, och frågan med facit.
  // Förklaringarna ligger bakom små frågetecken. help är de som är framme.
  const help = new Set()
  const hq = k => `<button class="qm" data-a="help" data-v="${k}" aria-label="Förklaring" aria-expanded="${help.has(k)}">?</button>`
  const ht = (k, html) => help.has(k) ? `<p class="hlp">${html}</p>` : ''
  const xb = (a, k, name) => ib(a, 'x', name, { attr: `data-k="${k}"` })
  function drawPanel(el = $('panel')) {
    const s = slide()
    if (!s) { el.innerHTML = '<div id="qstatus"></div>'; drawStatus(); return }
    const k = typeOf(s), dis = locked(s) ? 'disabled' : ''
    let body = ''
    if (askImport) body = `<div class="pask"><p><b>Quizet har redan ${oldCount} frågor</b> från frågeredigeraren. Från och med nu är det frågorna i presentationen som gäller.</p>
        <button class="pri" data-a="import">Hämta in dem som slajdar först</button>
        <button class="sec" data-a="replace">Börja om här, de gamla ersätts</button>
        <button class="link" data-a="noask">Avbryt</button></div>`
    else if (k === 'moment') body = wheelPanel(s, wheelOf(s))
    else if (k === 'asikt') body = pollPanel(s, pollOf(s))
    else if (k === 'slide') body = '<h2>Vanlig slajd</h2><p class="mut">Visas bara, det finns inget att svara på.</p>'
    else if (k === 'round') body = `
      <h2>Runda ${s.ref?.g || ''} ${hq('round')}</h2>${ht('round', 'En rundstart är valfri. Den samlar frågorna efter den, så att lagen har alla framme samtidigt. Ska rundan sluta tidigare? Välj den första frågan som inte ska vara med och bocka ur ”Hör till rundan”.')}
      <label for="pt">Rundans namn</label><input id="pt" data-f="title" value="${esc(s.title || '')}" placeholder="Kakafonin" ${dis}>
      <p class="mut">${(() => { const f = deck.slides.filter(x => kindOf(x) === 'question' && x.ref?.r === s.ref?.r).map(x => x.ref.n), n = f.length; return n ? `Rundan har ${n} ${n === 1 ? 'fråga' : 'frågor'}: Fråga ${f[0]}${n > 1 ? `–${f[n - 1]}` : ''}.` : 'Rundan har inga frågor än.' })()}</p>`
    else {
      const q = s.q, qt = q.bet ? 'bet' : q.kind
      body = `
        <h2>Fråga ${s.ref?.n || ''}</h2>
        <div class="qgridt" role="group" aria-label="Typ av fråga">${QTYPES.map(([v, , l]) => `<button data-a="qkind" data-v="${v}" title="${l}" aria-label="${l}" aria-pressed="${qt === v}" ${dis}>${ic(v)}</button>`).join('')}</div>
        <p class="qnow"><b>${QTYPES.find(t => t[0] === qt)?.[2] || ''}</b> ${QTYPES.find(t => t[0] === qt)?.[3] || ''}</p>
        ${q.bet ? `
          <label for="pbet">Kategori</label>
          <input id="pbet" data-f="bet" data-p="cat" value="${esc(q.bet.cat)}" maxlength="100" placeholder="Svenskt 90-tal" ${dis}>
          <div class="sldset"><label>Högsta insats <select data-f="bet" data-p="max" ${dis}>${Array.from({ length: BET_MAX }, (_, i) => `<option value="${i + 1}" ${Number(q.bet.max) === i + 1 ? 'selected' : ''}>${i + 1} p</option>`).join('')}</select></label> ${hq('bet')}</div>
          ${ht('bet', 'Lagen ser bara kategorin och slajdens bakgrund tills ni trycker Visa frågan i Kör quiz. Då låses insatserna. Rätt svar ger frågans poäng plus insatsen. Fel eller blankt drar av insatsen. Halvt rätt ger bara frågans poäng. Den som avstår får frågans vanliga poäng.')}
          <div class="tfpick bzpick">${[['text', 'Skriv svar'], ['mc', 'Flerval'], ['tf', 'Sant/falskt']].map(([v, l]) => `<button class="${q.kind === v ? 'on' : ''}" data-a="betkind" data-v="${v}" aria-pressed="${q.kind === v}" ${dis}>${l}</button>`).join('')}</div>` : ''}
        <label for="pl">${q.kind === 'live' ? 'Rubrik' : 'Frågan'}</label>
        <textarea id="pl" data-f="label" rows="${q.kind === 'live' ? 1 : 2}" placeholder="${q.kind === 'live' ? 'Karaoke' : 'Vem sjöng Euphoria?'}" ${dis}>${esc(q.label)}</textarea>
        ${q.kind === 'text' ? `
          <h3>Rätt svar${q.fields.length > 1 ? ' per fält' : ''} ${hq('facit')}</h3>${facitHelp(ALT_HELP)}
          ${q.fields.map((f, i) => `<div class="frow">
            ${q.fields.length > 1 ? `<input data-f="field" data-k="${i}" value="${esc(f)}" placeholder="Fält, t.ex. Låt" aria-label="Fältets namn" ${dis}>` : ''}
            <input class="facit" data-f="facit" data-k="${i}" value="${esc(q.facit[i] || '')}" placeholder="Rätt svar" aria-label="Rätt svar" ${dis}>
            ${q.fields.length > 1 && !dis ? `${xb('fdel', i, 'Ta bort fältet')}` : ''}</div>
            ${altRows(q, i, q.fields.length > 1 ? f.trim() : '')}`).join('')}
          ${q.fields.length < 4 && !dis ? `<button class="link" data-a="fadd">+ Ett svarsfält till${q.fields.length === 1 ? ' (t.ex. låt och artist)' : ''}</button>` : ''}`
        : q.kind === 'pin' ? `
          <h3>Bilden ${hq('pin')}</h3>${ht('pin', 'Till exempel en karta eller ett skivomslag. Ringarnas radie räknas i procent av bildens bredd. Lagen ser bara bilden, aldrig ringarna.')}
          ${q.img ? `<div class="pinedit${dis ? '' : ' on'}">${pinBoardHTML({ pin: { img: q.img, ar: q.ar } }, q.x == null ? [] : [q.x, q.y, ...deckToQuiz(structuredClone(q)).facit.slice(2)], [])}</div>
            <p class="mut">${q.x == null ? '<b>Klicka på bilden där rätt svar är.</b>' : 'Klicka på bilden för att flytta rätt punkt.'}</p>` : ''}
          ${dis ? '' : `<button class="sec small" data-a="pinimg">${q.img ? 'Byt bild' : 'Välj en bild'}</button>`}
          <div class="sldset">
            <label><span class="sdot g"></span>Hel poäng inom <input data-f="pn" data-p="green" value="${esc(q.green)}" inputmode="decimal" ${dis}> %</label>
            <label><span class="sdot y"></span>Halv poäng inom <input data-f="pn" data-p="yellow" value="${esc(q.yellow)}" inputmode="decimal" ${dis}> %</label></div>`
        : q.kind === 'sld' ? `
          <div class="sldset">
            <label>Från <input data-f="sl" data-p="min" value="${esc(q.min)}" inputmode="decimal" ${dis}></label>
            <label>Till <input data-f="sl" data-p="max" value="${esc(q.max)}" inputmode="decimal" ${dis}></label>
            <label>Steg <input data-f="sl" data-p="step" value="${esc(q.step)}" inputmode="decimal" ${dis}></label>
            <label>Enhet <input data-f="sl" data-p="unit" value="${esc(q.unit)}" placeholder="t.ex. km" maxlength="12" ${dis}></label></div>
          <h3>Rätt svar ${hq('facit')}</h3>${facitHelp()}
          <input class="facit" data-f="sl" data-p="answer" value="${esc(q.answer)}" inputmode="decimal" placeholder="T.ex. 1984" ${dis}>
          <div class="sldset">
            <label><span class="sdot g"></span>Hel poäng inom ± <input data-f="sl" data-p="green" value="${esc(q.green)}" inputmode="decimal" ${dis}></label>
            <label><span class="sdot y"></span>Halv poäng inom ± <input data-f="sl" data-p="yellow" value="${esc(q.yellow)}" inputmode="decimal" ${dis}></label></div>
          <div id="sldhint"></div>`
        : q.kind === 'live' ? `
          <div class="sldset"><label>Bonus till laget som går upp <input data-f="bset" data-p="bonus" value="${esc(q.bonus)}" inputmode="decimal" ${dis}> p</label></div>
          <h3>Så går det till ${hq('live')}</h3><p class="mut">Frågan skriver ni under kvällen, i Kör quiz.</p>
          ${ht('live', 'I Kör quiz väljer ni vilka lag som är uppe, ger bonusen med ett tryck och skriver frågan medan de håller på. Den går att göra som skriv svar eller flerval, och lagen ser den först när ni trycker Skicka frågan. Blir det ingen fråga går det bra att bara dela ut poäng. Skriv 0 om det inte ska vara någon bonus.')}`
        : q.kind === 'buzz' ? `
          <h3>Hur svarar laget? ${hq('buzz')}</h3>
          <div class="tfpick bzpick">${[['shout', 'Ropa ut', 'Kaptenen drar, laget ropar svaret. Ni trycker Rätt eller Fel i Kör quiz.'], ['write', 'Skriv först', 'Laget skriver och låser svaret, sedan drar kaptenen. Appen rättar i dragordning.']].map(([v, l, d]) =>
            `<button class="${q.mode === v ? 'on' : ''}" data-a="bzmode" data-v="${v}" aria-pressed="${q.mode === v}" title="${d}" ${dis}>${l}</button>`).join('')}</div>
          ${ht('buzz', `${q.mode === 'write' ? 'Alla i laget skriver i samma fält och godkänner (kaptenen kan lägga veto). Spaken är grå tills svaret är låst. Är första lagets svar fel går turen automatiskt vidare till nästa.' : 'Laget ropar ut svaret högt. Trycker ni ❌ Fel går turen vidare till nästa lag i kön, och storbilden visar vem som står på tur.'} Spaken är låst tills ni släpper den i Kör quiz. Bara kaptenen kan dra, och servern tar tiden. Fel svar ger alltid 0. I rättningen kan ni skriva egna poäng per lag.`)}
          <label>Rätt svar ${q.mode === 'write' ? '' : '<span class="mut">(bara för er, lagen ser det inte)</span>'}</label>
          <input class="facit" data-f="bzans" value="${esc(q.answer || '')}" placeholder="${q.mode === 'write' ? 'Rätt svar' : 'Valfritt, en lapp till er'}" aria-label="Rätt svar" ${dis}>
          ${altRows(q, 0)}
          <div class="sldset"><label>Poäng för rätt svar <input data-f="bset" data-p="pts" value="${esc(q.pts)}" inputmode="decimal" ${dis}> p</label></div>`
        : q.kind === 'trap' ? (() => { const n = trapN(q), rad = (i, x) => `<div class="frow"><span class="tpp">${trapPts(n, i + 1)} p</span>${x}</div>`, steg = f => Array.from({ length: n }, (_, i) => rad(i, f(i))).join('')
          return `
          <h3>Ledtrådarna ${hq('trap')}</h3>
          <div class="tfpick bzpick trpick">${TRAP_MODES.map(([v, l, d]) => `<button class="${q.mode === v ? 'on' : ''}" data-a="tmode" data-v="${v}" aria-pressed="${q.mode === v}" title="${d}" ${dis}>${l}</button>`).join('')}</div>
          ${ht('trap', `I Kör quiz visar ni en ledtråd i taget. Första är värd ${n} p och sista 1 p. Laget väljer själv när det låser, och sedan går svaret inte att ändra. Fel svar ger 0, aldrig minus. Ledtrådar som inte har visats går inte att läsa i mobilerna.${s.timer ? ' Timern startar när sista ledtråden visas.' : ''}`)}
          <label class="tpn">Antal <select data-f="tn" ${dis}>${Array.from({ length: TRAP_MAX - TRAP_MIN + 1 }, (_, i) => `<option ${i + TRAP_MIN === n ? 'selected' : ''}>${i + TRAP_MIN}</option>`).join('')}</select></label>
          ${q.mode === 'img' ? `${q.img ? `<div class="tpprev">${Array.from({ length: n }, (_, i) => { const u = i === n - 1 ? q.img : q.ims?.[i]; return `<figure>${u ? `<img src="${esc(u)}" alt="Steg ${i + 1}" draggable="false">` : '<span class="mut">…</span>'}<figcaption>${trapPts(n, i + 1)} p</figcaption></figure>` }).join('')}</div>` : '<p class="mut">Till exempel ett skivomslag. Appen gör de suddiga stegen åt er.</p>'}
            ${dis ? '' : `<button class="sec small" data-a="trapimg">${q.img ? 'Byt bild' : 'Välj en bild'}</button>`}`
          : q.mode === 'snd' ? `${q.snd ? `<div class="arow"><b>${esc(q.snd.name || 'Låten')}</b><audio controls preload="none" src="${esc(q.snd.url)}"></audio></div>` : '<p class="mut">Låten börjar om från början för varje ledtråd och spelas lite längre. Vill ni börja mitt i låten klipper ni filen först.</p>'}
            ${dis ? '' : `<button class="sec small" data-a="trapsnd">${q.snd ? 'Byt låt' : 'Välj en låt'}</button>`}
            <div class="tpsecs">${steg(i => `<input data-f="tsec" data-k="${i}" value="${esc(String(q.secs?.[i] ?? '').replace('.', ','))}" inputmode="decimal" aria-label="Sekunder, ledtråd ${i + 1}" ${dis}> <span class="mut">sek</span>`)}</div>`
          : steg(i => `<input data-f="tclue" data-k="${i}" value="${esc(q.clues?.[i] || '')}" maxlength="300" placeholder="${['Svårast först', '', '', '', '', ''][i] || (i === n - 1 ? 'Lättast sist' : `Ledtråd ${i + 1}`)}" aria-label="Ledtråd ${i + 1}" ${dis}>`)}
          <h3>Rätt svar ${hq('facit')}</h3>${facitHelp(ALT_HELP)}
          <input class="facit" data-f="bzans" value="${esc(q.answer || '')}" placeholder="Rätt svar" aria-label="Rätt svar" ${dis}>
          ${altRows(q, 0)}` })()
        : q.kind === 'brain' ? (() => { const n = q.items.filter(x => x.trim()).length, bon = Number(String(q.bonus ?? '').replace(',', '.')) || 0, mx = String(q.max ?? '').trim()
          return `
          <h3>Alla rätta svar ${hq('brain')}</h3>${ht('brain', `Till exempel alla artister som hörs. Laget kastar in ett förslag i taget i en gemensam lista. 1 p per träff, fel gissningar ger 0, aldrig minus. ${mx ? 'Taket gäller hela laget tillsammans.' : 'Utan tak får laget gissa hur mycket som helst.'} Facit syns bara här.`)}
          ${q.items.map((o, i) => `<div class="frow"><span class="mut ordnr">${i + 1}</span>
            <input data-f="oitem" data-k="${i}" value="${esc(o)}" placeholder="Rätt svar" aria-label="Rätt svar ${i + 1}" ${dis}>
            ${!dis && q.items.length > 1 ? `${xb('idel', i, 'Ta bort')}` : ''}</div>`).join('')}
          ${q.items.length < BRAIN_MAX && !dis ? '<button class="link" data-a="iadd">+ Ett rätt svar till</button>' : ''}
          <div class="sldset">
            <label>Jackpot-bonus vid alla rätt <input data-f="bset" data-p="bonus" value="${esc(q.bonus)}" inputmode="decimal" ${dis}> p</label>
            <label>Max antal förslag per lag <input data-f="bset" data-p="max" value="${esc(q.max)}" inputmode="numeric" placeholder="Obegränsat" ${dis}></label></div>
          <p class="mut">Totalt ${n} p${bon ? ` + ${String(bon).replace('.', ',')} p i bonus om laget har alla rätt` : ''}.</p>` })()
        : q.kind === 'pair' ? (() => {
          const n = q.pairs.length, f = q.fakes.length, full = n + f >= PAIR_MAX, pics = q.pairs.some(p => p.li || p.ri) || q.fakes.some(p => p.ri)
          const pic = (side, k, u, name) => `<span class="mcpic">${u ? `<button data-a="pairimg" data-k="${side}${k}" title="Byt bild" aria-label="Byt bild, ${name}" ${dis}><img src="${esc(u)}" alt="" draggable="false"></button>${dis ? '' : `<button class="mcoff" data-a="pairoff" data-k="${side}${k}" title="Ta bort bilden" aria-label="Ta bort bilden, ${name}">✕</button>`}`
            : `<button class="none" data-a="pairimg" data-k="${side}${k}" title="Lägg till bild" aria-label="Lägg till bild, ${name}" ${dis}>${ic('addimg')}</button>`}</span>`
          const side = (s, k, t, u, name, ph) => `<div class="frow mcrow" data-row="${s}${k}">${pic(s, k, u, name)}<input data-f="pairt" data-k="${s}${k}" value="${esc(t)}" maxlength="60" placeholder="${u ? 'Text (valfri)' : ph}" aria-label="${name}" ${dis}></div>`
          return `
          <h3>Par som hör ihop ${hq('pair')}</h3>${ht('pair', 'Skriv det som hör ihop bredvid varandra, med text eller bild. Lagen får sakerna till höger blandade och drar linjer. Bildknappen lägger till en bild, och det går att dra in bilder på rutan. Texten är valfri när det finns en bild. Skriver ni text på en bild ser lagen den.')}
          ${q.pairs.map((p, i) => `<div class="kp-edit"><b>${i + 1}</b><div>${side('l', i, p.l, p.li, `par ${i + 1}, vänster`, 'Till vänster, t.ex. Paella')}${side('r', i, p.r, p.ri, `par ${i + 1}, höger`, 'Hör ihop med')}</div>${n > PAIR_MIN && !dis ? xb('pairdel', i, 'Ta bort paret') : ''}</div>`).join('')}
          ${!full && !dis ? '<button class="link" data-a="pairadd">+ Ett par till</button>' : ''}
          <h3>Falska alternativ ${hq('fake')}</h3>${ht('fake', 'De ligger till höger men hör inte ihop med något. Då ger det sista paret inte sig självt.')}
          ${q.fakes.map((p, i) => `<div class="kp-edit"><b>✗</b><div>${side('f', i, p.r, p.ri, `falskt alternativ ${i + 1}`, 'Hör inte ihop med något')}</div>${dis ? '' : xb('fakedel', i, 'Ta bort')}</div>`).join('')}
          ${!full && f < FAKE_MAX && !dis ? '<button class="link" data-a="fakeadd">+ Ett falskt alternativ</button>' : ''}
          <div class="segopts"><label class="chk"><input type="checkbox" data-f="oall" ${q.all ? 'checked' : ''} ${dis}> Allt måste vara rätt</label></div>
          <p class="mut">${q.all ? `Bara helt rätt ger poäng (${n} p).` : `1 p per rätt par, totalt ${n} p. Fel ger aldrig minus.`}${full ? ` Högst ${PAIR_MAX} rutor per sida.` : ''}${pics && n + f > 6 ? ' Med bilder blir fler än 6 rutor små i mobilen.' : ''}</p>` })()
        : q.kind === 'ord' ? `
          <h3>Sakerna i rätt ordning ${hq('ord')}</h3>${ht('ord', 'Skriv dem i rätt ordning här. Lagen får dem blandade.')}
          ${q.items.map((o, i) => `<div class="frow"><span class="mut ordnr">${i + 1}</span>
            <input data-f="oitem" data-k="${i}" value="${esc(o)}" placeholder="${['Först', 'Sedan', 'Sedan'][i] || 'Sedan'}" aria-label="Plats ${i + 1}" ${dis}>
            ${!dis ? `${ib('iup', 'up', 'Flytta upp', { off: !i, attr: `data-k="${i}"` })}${ib('idown', 'down', 'Flytta ner', { off: i === q.items.length - 1, attr: `data-k="${i}"` })}${q.items.length > 2 ? `${xb('idel', i, 'Ta bort')}` : ''}` : ''}</div>`).join('')}
          ${q.items.length < ORD_MAX && !dis ? '<button class="link" data-a="iadd">+ En sak till</button>' : ''}
          <div class="segopts"><label class="chk"><input type="checkbox" data-f="oall" ${q.all ? 'checked' : ''} ${dis}> Hela ordningen måste vara rätt</label></div>
          <p class="mut">${q.all ? `Bara helt rätt ordning ger poäng (${q.items.filter(x => x.trim()).length} p).` : `1 p per sak på rätt plats, totalt ${q.items.filter(x => x.trim()).length} p.`}</p>`
        : q.kind === 'seg' ? `
          <h3>Kolumner ${hq('seg')}</h3>${ht('seg', q.any ? 'Till exempel Artist och Låt. Raderna får stå i vilken ordning som helst. Appen parar ihop varje rad med rätt facit.' : 'Till exempel Artist och Låt. Varje rad måste stå på rätt plats.')}
          <div class="segcols">${q.cols.map((c, j) => `<span class="frow"><input data-f="scol" data-k="${j}" value="${esc(c)}" placeholder="Kolumnens namn" aria-label="Kolumn ${j + 1}" ${dis}>${q.cols.length > 1 && !dis ? `${xb('scoldel', j, 'Ta bort kolumnen')}` : ''}</span>`).join('')}
            ${q.cols.length < SEG_MAX_COLS && !dis ? '<button class="link" data-a="scoladd">+ Kolumn</button>' : ''}</div>
          <div class="segopts"><label>Rader <input type="number" min="1" max="${SEG_MAX_ROWS}" data-f="srows" value="${q.rows}" ${dis}></label>
            <label class="chk"><input type="checkbox" data-f="sany" ${q.any ? 'checked' : ''} ${dis}> Raderna får stå i valfri ordning</label></div>
          <p class="mut">1 p per ruta, totalt ${q.rows * q.cols.length} p.</p>
          <h3>Rätt svar ${hq('facit')}</h3>${facitHelp('Med plusset i en ruta godkänner ni fler svar där, till exempel en gästartist. De ger samma poäng, och storbilden visar bara det översta svaret. ')}
          <table class="segtab"><thead><tr><th></th>${q.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
            ${q.facit.map((row, r) => `<tr><td class="mut">${r + 1}</td>${row.map((v, j) => `<td><input data-f="sfacit" data-k="${r}" data-j="${j}" value="${esc(v)}" aria-label="Rad ${r + 1}, ${esc(q.cols[j])}" ${dis}>${altRows(q, r * q.cols.length + j, `rad ${r + 1}, ${q.cols[j]}`, true)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
        : q.kind === 'tf' ? `
          <h3>Rätt svar ${hq('facit')}</h3>${facitHelp()}
          <div class="tfpick">${TF.map((o, i) => `<button class="${q.facit === o ? 'on' : ''} ${i ? 'no' : 'yes'}" data-a="tfright" data-v="${o}" aria-pressed="${q.facit === o}" ${dis}>${i ? '✗' : '✓'} ${o}</button>`).join('')}</div>
          ${q.facit ? '' : '<p class="mut">Välj om påståendet är sant eller falskt.</p>'}`
        : `
          <h3>Alternativ ${hq('facit')}</h3>${facitHelp(`${q.multi ? 'Bocka för alla rätta svar.' : 'Klicka i rundeln vid rätt svar.'} Bildknappen lägger till en bild, från biblioteket eller datorn. Det går också att dra in en bild på raden, även från en annan webbsida. Texten är valfri när det finns en bild, och lagen ser den. `)}
          ${mcRows(q).map((r, i) => `<div class="frow mcrow" data-row="${i}">
            <input type="${q.multi ? 'checkbox' : 'radio'}" name="right" data-f="right" data-k="${i}" ${r.ok ? 'checked' : ''} aria-label="${LETTERS[i]} är rätt svar" ${dis}>
            <span class="mcpic">${r.img ? `<button data-a="optimg" data-k="${i}" title="Byt bild" aria-label="Byt bild på ${LETTERS[i]}" ${dis}><img src="${esc(r.img)}" alt="" draggable="false"></button>${dis ? '' : `<button class="mcoff" data-a="optoff" data-k="${i}" title="Ta bort bilden" aria-label="Ta bort bilden på ${LETTERS[i]}">✕</button>`}`
              : `<button class="none" data-a="optimg" data-k="${i}" title="Lägg till bild" aria-label="Lägg till bild på ${LETTERS[i]}" ${dis}>${ic('addimg')}</button>`}</span>
            <input data-f="opt" data-k="${i}" value="${esc(r.t)}" maxlength="100" placeholder="${r.img ? 'Text (valfri)' : `Alternativ ${LETTERS[i]}`}" aria-label="Alternativ ${LETTERS[i]}" ${dis}>
            ${q.options.length > 2 && !dis ? `${xb('odel', i, 'Ta bort alternativet')}` : ''}</div>`).join('')}
          ${q.options.length < MC_MAX && !dis ? '<button class="link" data-a="oadd">+ Ett alternativ till</button>' : ''}
          <div class="mcset"><label class="chk"><input type="checkbox" data-f="mmulti" ${q.multi ? 'checked' : ''} ${dis}> Flera kan vara rätt</label>
          ${q.multi ? (() => { const n = mcRows(q).filter(r => r.ok).length, pick = Number(q.pick) || 0
            return `<label>Laget får välja <select data-f="mpick" ${dis}><option value="">hur många som helst</option>${q.options.map((_, i) => `<option value="${i + 1}" ${pick === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
            <label class="chk"><input type="checkbox" data-f="mall" ${q.all ? 'checked' : ''} ${dis}> Allt måste vara rätt för att ge poäng</label>
            <p class="mut">${!n ? 'Bocka för de rätta svaren.' : q.all ? `Exakt rätt ger ${n} p, annars 0.` : `1 p per rätt, högst ${pick ? Math.min(pick, n) : n} p. Fel ger aldrig minus.`}${!q.all && n && !pick ? ' Utan gräns kan ett lag markera allt och få full poäng.' : ''}</p>` })() : ''}</div>`}
        <section><h3><label class="chk"><input type="checkbox" data-f="timeron" ${s.timer ? 'checked' : ''}> Timer</label> ${hq('timer')}</h3>
          ${s.timer ? `<div class="tmrpick">${[20, 30, 45, 60, 90, 120].map(v => `<button class="${Number(s.timer) === v ? 'on' : ''}" data-a="tmrsec" data-v="${v}">${v < 60 ? v + ' s' : v % 60 ? `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}` : v / 60 + ' min'}</button>`).join('')}
            <label>eller <input type="number" min="5" max="3600" step="5" data-f="timer" value="${Number(s.timer)}" aria-label="Sekunder"> s</label></div>
          ${ht('timer', `Timern startar när ${q.kind === 'live' ? 'ni skickar frågan' : q.bet ? 'ni trycker Visa frågan' : q.kind === 'trap' ? 'den sista ledtråden visas' : 'frågan visas på storbilden'}. När tiden är slut låses frågan: lagets låsta svar, annars majoriteten, annars kaptenens och sist styrmannens. Skeppsklockan slår två slag.${s.ref?.g ? '' : ' Sedan stängs frågan av sig själv.'}`)}`
          : ht('timer', `Utan timer är frågan öppen tills ni stänger ${s.ref?.g ? 'rundan' : 'den'}.`)}
          ${groupBox(s, dis)}</section>`
    }
    el.innerHTML = `
      <div class="seg kinds">${KINDS.map(([v, l]) => `<button class="${k === v ? 'on' : ''}" data-a="kind" data-v="${v}" ${started && v !== k && !(plain(v) && plain(k)) ? `disabled title="Låst, för quizet har börjat"` : ''}>${l}</button>`).join('')}</div>
      ${body}<div id="qstatus"></div>
      <section><h3>Ljud ${hq('audio')}<span class="grow"></span>${ib('aadd', 'plus', 'Lägg till ljud')}</h3>${ht('audio', `Spelas från Kör quiz på datorn, aldrig i mobilerna. Det går också att dra in en ljudfil på slajden. Högst ${MAX_MB.audio} MB.`)}
        ${(s.audio || []).map((a, i) => `<div class="arow">
          <input data-f="aname" data-k="${i}" value="${esc(a.name)}" aria-label="Ljudfilens namn">
          <audio controls preload="none" src="${esc(a.url)}"></audio>
          ${xb('adel', i, `Ta bort ${esc(a.name)}`)}</div>`).join('') || '<p class="mut">Inget ljud på slajden.</p>'}
        <label class="rg">Övergång<select id="ptr" data-f="transition">${TRANSITIONS.map(([v, l]) => `<option value="${v}" ${(s.transition || 'none') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></section>`
    if (el !== $('panel')) return
    grow($('pl'))
    drawStatus(); drawSldHint()
  }
  // Den andra värden ändrade något medan du skriver i panelen: uppdatera de andra fälten utan att störa det du skriver i.
  // Annars ligger gammal text kvar där, och den skulle skriva över den andras när du går vidare till det fältet.
  // was är värdet i fältet du skriver i, före den andras ändring. Har den andra ändrat just det fältet byts texten där också.
  const fields = el => [...el.querySelectorAll('[data-f]')], fieldKey = x => ['f', 'k', 'j', 'p'].map(d => x.dataset[d] ?? '').join('|')
  function focusedValue() {
    const ae = document.activeElement
    if (ae?.id === 'notes') return slide()?.notes || ''
    if (!ae?.dataset?.f || !ae.closest('#panel')) return null
    const tmp = document.createElement('div'); drawPanel(tmp)
    return fields(tmp).find(x => fieldKey(x) === fieldKey(ae))?.value ?? null
  }
  function setKeepingCaret(x, v) {
    const a = x.selectionStart, b = x.selectionEnd
    x.value = v
    if (a != null) try { x.setSelectionRange(a, b) } catch { /* sifferfält saknar markör */ }
  }
  function refreshPanel(was) {
    const p = $('panel'), ae = document.activeElement, tmp = document.createElement('div'), key = fieldKey
    drawPanel(tmp)
    const now = fields(p), next = fields(tmp)
    if (now.map(key).join() === next.map(key).join()) {
      now.forEach((x, i) => { if (x === ae && (was == null || was === next[i].value)) return; if (x.type === 'checkbox' || x.type === 'radio') x.checked = next[i].checked; else if (x.value !== next[i].value) { if (x === ae) setKeepingCaret(x, next[i].value); else x.value = next[i].value } })
      grow($('pl')); drawStatus(); return
    }
    // Fält har kommit till eller försvunnit: rita om och ställ markören där den var
    const k = ae.dataset.f && key(ae), a = ae.selectionStart, b = ae.selectionEnd
    drawPanel()
    const again = k && fields(p).find(x => key(x) === k)
    if (again) { again.focus(); if (a != null) try { again.setSelectionRange(a, b) } catch { /* sifferfält saknar markör */ } }
  }

  // Ligger frågan i en runda? Bocka ur för att avsluta rundan före den här frågan, bocka i för att ta med den.
  const groupBefore = s => deck.slides.slice(0, deck.slides.indexOf(s)).findLast(x => kindOf(x) === 'round')
  function groupBox(s, dis) {
    const r = groupBefore(s)
    if (!r) return ''
    const first = s.ref?.g && s.ref.q === 1   // rundans första fråga hör alltid till den
    return `<h3><label class="chk"><input type="checkbox" data-a="ingroup" ${s.ref?.g ? 'checked' : ''} ${dis || (first ? 'disabled' : '')}> Hör till rundan ”${esc(r.title || 'Rundans namn')}”</label> ${hq('group')}</h3>
      ${ht('group', s.ref?.g ? first ? 'Rundans första fråga. Lagen ser rundans alla frågor samtidigt.' : 'Lagen ser rundans alla frågor samtidigt. Bocka ur om rundan ska sluta före den här frågan.' : 'Frågan står för sig själv och öppnas när den visas på storbilden.')}`
  }

  // Snurrhjulet: rubriken, fälten och färgerna. Hjulet på slajden följer med medan man skriver.
  const plain = v => ['slide', 'moment', 'asikt'].includes(v)   // slajder utan fråga går att lägga till och ändra även när quizet har börjat
  function wheelPanel(s, w) {
    const n = w.f.length, from = linkedPoll(deck.slides, cur)
    return `<h2>Snurrhjul ${hq('wheel')}</h2>${ht('wheel', 'I Kör quiz blir den gula knappen SNURRA. Slumpen väljer ett fält, och alla har lika stor chans. När hjulet stannar fyller temat storbilden och visas i lagens mobiler. Lägg det efter linjen där rättningen börjar, så kommer det direkt efter prispallen.')}
      <label for="pwr">Rubrik</label><input id="pwr" data-f="wr" value="${esc(w.r || '')}" maxlength="60" placeholder="${WHEEL_TITLE}">
      ${from ? `<p class="mut">Fälten fylls av ${pollOf(from).k === 'box' ? 'önskelådan' : 'omröstningen'} på slajd ${deck.slides.indexOf(from) + 1}. De här används bara om det kommer in färre än två svar.</p>` : ''}
      <section><h3>Fält<span class="grow"></span><span class="wstep"><button class="b" data-a="wless" aria-label="Färre fält" ${n <= WHEEL_MIN ? 'disabled' : ''}>−</button><b aria-live="polite">${n}</b><button class="b" data-a="wmore" aria-label="Fler fält" ${n >= WHEEL_MAX ? 'disabled' : ''}>+</button></span></h3>
        ${w.f.map((f, i) => `<div class="frow"><input type="color" data-f="wc" data-k="${i}" value="${esc(f.c)}" aria-label="Färg på fält ${i + 1}"><input data-f="wt" data-k="${i}" value="${esc(f.t)}" maxlength="28" placeholder="Fält ${i + 1}" aria-label="Text i fält ${i + 1}" autocomplete="off">${n > WHEEL_MIN ? xb('wdel', i, `Ta bort fält ${i + 1}`) : ''}</div>`).join('')}</section>
      <section><h3>Färdiga färger</h3><div class="wpals">${Object.entries(PALETTES).map(([name, p]) => `<button data-a="wpal" data-v="${name}"><span>${p.map(c => `<i style="background:${c}"></i>`).join('')}</span>${name}</button>`).join('')}</div>
        <div class="frow wcols"><label><input type="color" data-f="wrim" value="${esc(w.rim)}"> Ratten</label><label><input type="color" data-f="wbg" value="${esc(hexOf(s.bg) || DEFAULT_BG)}"> Bakgrunden</label></div></section>`
  }

  // Åsikter: en omröstning eller en önskelåda, och kopplingen till snurrhjulet
  function pollPanel(s, p) {
    const box = p.k === 'box', n = p.a?.length || 0, can = wheelAfter(deck.slides, cur), on = can && !!p.link, max = Math.min(WISH_MAX, Number(p.max) || 3)
    const sw = (f, on, t, off) => `<label class="chk"><input type="checkbox" data-f="${f}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}> ${t}</label>`
    return `<h2>Åsikter ${hq('poll')}</h2>${ht('poll', 'Var och en svarar för sig i sin egen mobil, helt anonymt och utan poäng. Det öppnar när slajden visas, och den gula knappen i Kör quiz stänger.')}
      <div class="seg">${[['poll', 'Omröstning'], ['box', 'Önskelåda']].map(([v, l]) => `<button class="${p.k === v ? 'on' : ''}" data-a="pkind" data-v="${v}">${l}</button>`).join('')}</div>
      <label for="ppq">Frågan</label><input id="ppq" data-f="pq" value="${esc(p.q || '')}" maxlength="80" placeholder="${POLL_Q[p.k]}">
      ${box ? `<section><h3>Förslag per person<span class="grow"></span><span class="wstep"><button class="b" data-a="pless" aria-label="Färre" ${max <= 1 ? 'disabled' : ''}>−</button><b aria-live="polite">${max}</b><button class="b" data-a="pmore" aria-label="Fler" ${max >= WISH_MAX ? 'disabled' : ''}>+</button></span></h3>
          <p class="mut">Förslagen kommer först till er i Kör quiz. Ni väljer vilka som visas.</p></section>`
        : `<section><h3>Alternativ<span class="grow"></span>${n < POLL_MAX ? ib('padd', 'plus', 'Lägg till alternativ') : ''}</h3>
          ${p.a.map((a, i) => `<div class="frow"><i class="asdot" style="background:${pollColor(i)}"></i><input data-f="pa" data-k="${i}" value="${esc(a.t)}" maxlength="${ALT_LEN}" placeholder="Alternativ ${i + 1}" aria-label="Alternativ ${i + 1}" autocomplete="off">${n > POLL_MIN ? xb('pdel', i, `Ta bort alternativ ${i + 1}`) : ''}</div>`).join('')}
          ${sw('plive', p.live !== false, 'Visa staplarna medan folk röstar')}</section>`}
      <section><h3>Snurrhjulet</h3>${sw('plink', on, 'Skicka svaren till snurrhjulet', !can)}
        ${on && !box ? sw('psize', p.size !== false, 'Fler röster ger större fält') : ''}
        <p class="mut">${!can ? 'Lägg ett snurrhjul (Moment) efter den här slajden, så går det att koppla ihop dem.' : !on ? 'Hjulet använder sina egna fält.' : box ? 'Förslagen ni visar blir fält i hjulet, högst 12.' : 'Alternativen som får röster blir fält i hjulet.'}</p></section>`
  }

  const ALT_HELP = 'Med ”Godkänn också” lägger ni till fler svar som ger samma poäng, till exempel en gästartist, ett svenskt namn eller en förkortning. Storbilden visar bara det översta svaret. '
  // Fler godkända svar under rätt svar för fält k. I segmentets rutor (cell) är det ont om plats, så där är knappen bara ett plus.
  function altRows(q, k, name = '', cell = false) {
    const list = altList(q, k), dis = started ? 'disabled' : ''
    return list.map((v, j) => `<div class="frow altrow">${cell ? '' : '<span class="mut">eller</span>'}<input class="facit" data-f="alt" data-k="${k}" data-j="${j}" value="${esc(v)}" maxlength="200" placeholder="${cell ? 'Eller' : 'Också rätt'}" aria-label="Också rätt svar ${j + 1}${name ? ` för ${esc(name)}` : ''}" ${dis}>${dis ? '' : ib('altdel', 'x', 'Ta bort svaret', { attr: `data-k="${k}" data-j="${j}"` })}</div>`).join('')
      + (dis || list.length >= ALT_MAX ? '' : `<button class="link altadd" data-a="altadd" data-k="${k}"${cell ? ` title="Godkänn också" aria-label="Godkänn också ett svar till, ${esc(name)}">+` : `>+ Godkänn också${name ? ` (${esc(name)})` : ''}`}</button>`)
  }
  const facitHelp = (pre = '') => ht('facit', `${pre}Facit syns bara här, aldrig på storbilden eller i mobilerna.`)

  // ---------- Redo för kvällen? ----------
  // Allt som saknas i frågorna, med slajden det gäller
  let todo = []
  function findTodo() {
    if (started || (!deck.quizInSlides && oldCount)) return []
    const late = pastLine(deck).map(s => ({ id: s.id, late: true, msg: 'ligger efter linjen där rättningen börjar' }))
    deck.slides.forEach((s, i) => {
      if (wheelOf(s)?.f.some(f => !String(f.t || '').trim()) && !linkedPoll(deck.slides, i)) late.push({ id: s.id, late: true, msg: 'snurrhjulet har fält utan text' })
      if (pollOf(s)?.a?.some(a => !String(a.t || '').trim())) late.push({ id: s.id, late: true, msg: 'omröstningen har alternativ utan text' })
    })
    return [...issues(quizFromDeck(deck)).map(e => ({ ...e, id: deck.slides.find(x => e.n ? kindOf(x) === 'question' && x.ref?.n === e.n : e.r && kindOf(x) === 'round' && x.ref?.r === e.r)?.id })), ...late]
  }
  // Slajder där något saknas får ett utropstecken i listan
  function markNeed() { const ids = new Set(todo.map(e => e.id)); $('thumbs').querySelectorAll('.th').forEach(t => t.classList.toggle('need', ids.has(t.dataset.id))) }
  function drawStatus() {
    todo = findTodo(); markNeed()
    const c = $('rcount'); c.hidden = started || (!deck.quizInSlides && oldCount > 0); c.textContent = todo.length || '✓'; c.classList.toggle('ok', !todo.length)
    const el = $('qstatus'); if (!el) return
    const mine = todo.filter(e => e.id && e.id === slide()?.id), n = deck.slides.filter(x => kindOf(x) === 'question').length
    el.innerHTML = started ? '' : !deck.quizInSlides ? oldCount ? `<p class="mut">Quizets ${oldCount} frågor ligger än så länge i frågeredigeraren.</p>` : ''
      : mine.length ? `<p class="msg"><b>Kvar att göra:</b> ${esc(mine.map(e => e.msg).join(', '))}.</p>`
      : todo.length ? '' : `<p class="ok">${n} ${n === 1 ? 'fråga' : 'frågor'}${dirty || saving ? '' : ', sparat i quizet ✓'}</p>`
  }
  function showReady() {
    drawStatus()
    const n = deck.slides.filter(x => kindOf(x) === 'question').length, by = id => deck.slides.find(x => x.id === id), whole = s => kindOf(s) === 'question' ? `Fråga ${s.ref?.n}. ${s.q?.label || 'Utan text'}` : wheelOf(s) ? 'Snurrhjul' : pollOf(s) ? 'Åsikter' : s.title || 'Runda'
    const body = started ? '<p>Quizet har redan börjat, så frågorna är låsta.</p>'
      : !deck.quizInSlides && oldCount ? `<p>Quizets ${oldCount} frågor ligger än så länge i frågeredigeraren. Hämta in dem som slajdar om ni vill visa dem från presentationen.</p><button class="pri" data-a="import">Hämta in quizets ${oldCount} frågor</button>`
      : todo.length ? `<div class="iss">${todo.map(e => { const s = by(e.id); return s ? `<button data-a="fix" data-v="${esc(s.id)}">${slideHTML(s)}<span><b>${esc(e.msg.charAt(0).toUpperCase() + e.msg.slice(1))}</b><small>${esc(whole(s))}</small></span></button>` : `<p>${esc(e.text)}.</p>` }).join('')}</div>${todo.some(e => !e.late) ? '<p class="mut">Frågorna sparas i quizet när allt är ifyllt.</p>' : ''}`
      : `<p>${n === 1 ? 'Frågan har' : `Alla ${n} frågor har`} text och facit. Det är bara att köra.</p>`
    const d = $('edlg')
    d.innerHTML = `<div class="ro"><h2>${todo.length ? `${todo.length === 1 ? 'En sak' : `${todo.length} saker`} kvar` : 'Redo för kvällen'}</h2><span class="grow"></span>${ib('shut', 'x', 'Stäng')}</div>${body}`
    if (!d.open) d.showModal()
  }
  $('edlg').addEventListener('click', e => { if (e.target === $('edlg')) $('edlg').close() })
  // Gå till slajden och ställ markören i första tomma rutan
  function fix(id) {
    const i = deck.slides.findIndex(x => x.id === id); $('edlg').close(); if (i < 0) return
    goTo(i); const f = [...$('panel').querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea')].find(x => !x.disabled && !x.value.trim() && !['unit', 'max'].includes(x.dataset.p)); f?.focus()
  }

  // ---------- Slajderna ----------
  function goTo(i) { cur = i; sels = []; pop = null; askImport = null; multi.clear(); anchor = deck.slides[i]?.id; drawAll() }
  // Frågor som flyttas eller kopieras hamnar i samma runda som slajden före. Följer deras rundstart med behåller de sin runda.
  function resettle(block) { let own = false; for (const s of block) { if (kindOf(s) === 'round') own = true; else if (!own) settle(deck, deck.slides.indexOf(s)) } }
  // Flytta slajdar så att de hamnar före den som nu ligger på plats to.
  // Linjen där rättningen börjar ligger kvar mellan de andra slajderna. Hamnar slajdarna precis intill den säger below på vilken sida.
  function moveSlides(list, to, below = false) {
    const set = new Set(list), rest = deck.slides.filter(x => !set.has(x)), at = deck.slides.slice(0, to).filter(x => !set.has(x)).length
    const block = deck.slides.filter(x => set.has(x)), moved = [...rest.slice(0, at), ...block, ...rest.slice(at)]
    const line = lineAt(deck), over = deck.slides.slice(0, line + 1).filter(x => !set.has(x)).length
    const next = { slides: moved }; if (line >= 0) putLine(next, over + (at < over || (at === over && !below) ? block.length : 0))
    if (moved.every((x, i) => x === deck.slides[i]) && (line < 0 || next.gradeAfter === deck.gradeAfter)) return
    // När quizet har börjat får rundor och frågor inte byta plats
    const was = JSON.stringify(quizFromDeck(deck)), now = started && JSON.stringify(quizFromDeck({ slides: structuredClone(moved) }))
    if (started && now !== was) { toast('Quizet har börjat, så frågorna och rundorna kan inte flyttas'); return }
    const here = slide()
    edit(() => { deck.slides = moved; if (line >= 0) deck.gradeAfter = next.gradeAfter; cur = moved.indexOf(here); sels = []; resettle(block) })
  }
  function copySlides(list) {
    edit(() => {
      const made = list.map(x => ({ ...structuredClone(x), id: uid() })), at = deck.slides.indexOf(list.at(-1)) + 1
      if (lineAt(deck) === at - 1) deck.gradeAfter = made.at(-1).id   // en kopia hamnar på samma sida om linjen
      deck.slides.splice(at, 0, ...made); cur = at; sels = []; multi = new Set(made.length > 1 ? made.map(x => x.id) : []); resettle(made)
    })
  }
  // En ny slajd efter den man är på. Precis vid linjen hamnar frågor och rundstarter före den, och vanliga slajder efter.
  function addSlide(v) {
    const n = blankSlide(), at = deck.slides.length ? cur + 1 : 0
    if (v === 'asikt') n.items.push(pollItem())
    if (v === 'moment') {
      n.items.push(wheelItem())
      // Ett hjul efter sista frågan hör till avslutningen. Finns ingen linje där rättningen börjar läggs den före hjulet.
      const isQ = x => kindOf(x) === 'question'
      if (lineAt(deck) < 0 && deck.slides.slice(0, at).some(isQ) && !deck.slides.slice(at).some(isQ)) {
        deck.gradeAfter = deck.slides[at - 1].id; toast('Rättningen börjar nu före hjulet, så att det kommer efter prispallen. Linjen går att dra i listan.')
      }
    }
    if (!plain(v) && at && lineAt(deck) === at - 1) deck.gradeAfter = n.id
    deck.slides.splice(at, 0, n); cur = at; sels = []
    if (!plain(v)) makeKind(v, n)
  }
  function removeSlides(list) {
    if (!list.length || list.some(locked)) return
    const at = deck.slides.indexOf(list[0]), set = new Set(list)
    const line = lineAt(deck), over = deck.slides.slice(0, line + 1).filter(x => !set.has(x)).length
    edit(() => { deck.slides = deck.slides.filter(x => !set.has(x)); if (line >= 0) putLine(deck, over); cur = clamp(at, 0, Math.max(0, deck.slides.length - 1)); sels = []; multi.clear() })
    toast(`${list.length > 1 ? `${list.length} slajdar är borttagna` : 'Slajden är borttagen'}. Ångra med pilen högst upp eller Ctrl+Z.`)
  }

  function drawNotes() { const n = $('notes'); n.value = slide()?.notes || ''; n.disabled = !slide(); sizeNotes() }
  function drawAll() { drawUndo(); drawThumbs(); drawStage(); drawTools(); drawPanel(); drawNotes() }

  // ---------- Knappar ----------
  async function importOld() {
    const made = slidesFromQuiz(src)
    edit(() => { deck.slides.push(...made); deck.quizInSlides = true; cur = deck.slides.length - made.length; sels = []; askImport = null })
    toast(`${made.length} slajdar skapade av quizets frågor`)
  }
  function makeKind(v, at) {
    const s = at ?? slide()
    setKind(s, v)
    if (v === 'round' && !s.title) s.title = `Runda ${deck.slides.filter(x => kindOf(x) === 'round').length}`
    const i = deck.slides.indexOf(s)
    if (v === 'question') settle(deck, i)
    // En ny rundstart samlar alla frågor efter sig, fram till nästa rundstart
    if (v === 'round') for (const x of deck.slides.slice(i + 1)) { if (kindOf(x) === 'round') break; delete x.solo }
    deck.quizInSlides = true
  }
  // Första gången en fråga eller rundstart görs, och det redan finns frågor från frågeredigeraren: fråga först
  const needAsk = v => !plain(v) && !deck.quizInSlides && oldCount > 0

  app.addEventListener('click', async e => {
    if (pop && !e.target.closest('.popwrap')) { pop = null; drawTools() }
    const b = e.target.closest('[data-a]'); if (!b) return
    const a = b.dataset.a, s = slide()
    // Format gäller det markerade. Allt annat gäller hela rutan, då är man klar med att skriva.
    if (ed && a !== 'pop' && !(pop === 'c-color' && ['gk', 'stop', 'gsw', 'gdir', 'gpre'].includes(a)) && !['smaller', 'bigger'].includes(a) && !(a === 'tog' && FMT.includes(b.dataset.v)) && !(a === 'col' && FMT.includes(b.dataset.k))) endWrite()
    if (a === 'go') {
      const i = +b.dataset.n, id = deck.slides[i]?.id, here = s?.id; if (!id) return
      if (e.shiftKey) {   // allt mellan den man började på och den här
        const from = Math.max(0, deck.slides.findIndex(x => x.id === (anchor || here))), [lo, hi] = from < i ? [from, i] : [i, from]
        multi = new Set(deck.slides.slice(lo, hi + 1).map(x => x.id)); cur = i; sels = []; askImport = null; drawAll(); return
      }
      if (e.ctrlKey || e.metaKey) {
        if (!multi.size && here) multi.add(here)
        if (multi.has(id)) multi.delete(id); else multi.add(id)
        if (!multi.size) multi.add(id)
        anchor = id; cur = multi.has(id) ? i : multi.has(here) ? cur : deck.slides.findIndex(x => multi.has(x.id)); sels = []; askImport = null; drawAll(); return
      }
      if (i !== cur || multi.size) goTo(i)
      return
    }
    if (a.startsWith('t-')) { if (s) { if (a === 't-ani' && pop === 'ani') { pop = null; drawTools() } else tl.act(a.slice(2), b.dataset.v, b) } return }
    if (a === 'undo' || a === 'redo') return undo(a === 'redo')
    if (a === 'gloff') return edit(() => { delete deck.gradeAfter })
    if (a === 'ready') return showReady()
    if (a === 'facit') return facits.open()
    if (a === 'shut') return $('edlg').close()
    if (a === 'fix') return fix(b.dataset.v)
    if (a === 'help') { const k = b.dataset.v; if (help.has(k)) help.delete(k); else help.add(k); drawPanel(); return }
    if (a === 'desel') return desel()
    if (a === 'import') { $('edlg').close(); return importOld() }
    if (a === 'noask') { askImport = null; drawPanel(); return }
    if (a === 'replace') { const v = askImport; askImport = null; return edit(() => { if (v.add) addSlide(v.kind); else makeKind(v.kind) }) }
    if (a === 'add') {
      const v = b.dataset.v || 'slide'
      if (needAsk(v)) { if (!s) return importOld(); askImport = { kind: v, add: true }; drawPanel(); desel(); return }
      multi.clear()
      return edit(() => addSlide(v))
    }
    if (a === 'pop') { pop = pop === b.dataset.v ? null : b.dataset.v; stop = 0; drawTools(); return }
    if (LIB[a]) return openLib(a, a === 'pairimg' ? b.dataset.k : +b.dataset.k)
    if (a === 'gif') { if (s) { pop = null; drawTools(); gifs.open({ sid: s.id }) } return }
    if (a === 'adel') { const k = +b.dataset.k; edit(() => { slide().audio.splice(k, 1); if (!slide().audio.length) delete slide().audio }); return }
    if (!s) return
    if (a === 'kind') {
      const v = b.dataset.v; if (v === typeOf(s)) return
      if (needAsk(v)) { askImport = { kind: v }; drawPanel(); return }
      return edit(() => {
        sels = []; s.items = s.items.filter(x => !x.wheel && !x.poll)
        if (plain(v)) s.kind = 'slide'; else makeKind(v)
        if (v === 'moment') s.items.unshift(wheelItem())
        if (v === 'asikt') s.items.unshift(pollItem())
      })
    }
    if (a === 'up') { const m = marked(); const i = deck.slides.indexOf(m[0]), l = lineAt(deck); return l >= 0 && i === l + 1 ? moveSlides(m, i) : moveSlides(m, i - 1, true) }   // först förbi linjen, sedan förbi nästa slajd
    if (a === 'down') { const m = marked(); const i = deck.slides.indexOf(m.at(-1)); return i === lineAt(deck) && i >= m.length ? moveSlides(m, i + 1, true) : moveSlides(m, i + 2) }
    if (a === 'dup') return copySlides(marked())
    if (a === 'del') return removeSlides(marked())
    // Frågan i panelen
    const q = s.q
    const p = pollOf(s)
    if (p && a === 'pkind') return p.k === b.dataset.v ? undefined : edit(() => { const { link, q } = p; for (const k in p) delete p[k]; Object.assign(p, blankPoll(b.dataset.v, q), link ? { link } : {}) })
    if (p?.a && a === 'padd' && p.a.length < POLL_MAX) return edit(() => { p.a.push(newAlt()) })
    if (p?.a && a === 'pdel' && p.a.length > POLL_MIN) return edit(() => { p.a.splice(+b.dataset.k, 1) })
    if (p && (a === 'pless' || a === 'pmore')) return edit(() => { p.max = Math.min(WISH_MAX, Math.max(1, (Number(p.max) || 3) + (a === 'pmore' ? 1 : -1))) })
    const w = wheelOf(s)
    if (w && a === 'wmore' && w.f.length < WHEEL_MAX) return edit(() => { w.f.push(newField(w)) })
    if (w && a === 'wless' && w.f.length > WHEEL_MIN) return edit(() => { w.f.pop() })
    if (w && a === 'wdel' && w.f.length > WHEEL_MIN) return edit(() => { w.f.splice(+b.dataset.k, 1) })
    if (w && a === 'wpal') return edit(() => { const p = paintFields(w.f.length, PALETTES[b.dataset.v]); w.f.forEach((f, i) => { f.c = p[i] }) })
    // Bocka ur: rundan slutar före den här frågan. Bocka i: den här (och de ensamma däremellan) kommer med i rundan.
    if (a === 'ingroup') return edit(() => {
      const r = groupBefore(s), i = deck.slides.indexOf(s)
      if (s.ref?.g) s.solo = true
      else for (const x of deck.slides.slice(deck.slides.indexOf(r) + 1, i + 1)) delete x.solo
    })
    if (a === 'qkind' && q && (q.bet ? 'bet' : q.kind) !== b.dataset.v) return edit(() => {
      const v = b.dataset.v, was = q.kind, keep = canBet(q.kind)   // Satsa läggs på frågan som den är, om den är fritext eller flerval
      if (v === 'bet') s.q = { ...(keep ? q : blankQ('text', q.label)), bet: { cat: '', max: BET_START } }
      else if (q.bet && q.kind === v) delete q.bet
      else s.q = blankQ(v, q.label)
      setKind(s, 'question')
      if (was !== v && (was === 'pair' || (v !== 'bet' && was === 'mc' && q.imgs?.some(Boolean)))) placeOptions(s, false)
    })
    if (a === 'betkind' && q?.bet && q.kind !== b.dataset.v) return edit(() => { s.q = { ...blankQ(b.dataset.v, q.label), bet: q.bet }; setKind(s, 'question') })
    if (a === 'fadd') return edit(() => { if (q.fields.length === 1 && q.fields[0] === 'Svar') q.fields[0] = 'Låt'; q.fields.push(q.fields.length === 1 ? 'Artist' : ''); q.facit.push('') })
    if (a === 'fdel') return edit(() => { q.fields.splice(+b.dataset.k, 1); q.facit.splice(+b.dataset.k, 1); q.alts?.splice(+b.dataset.k, 1); if (q.fields.length === 1) q.fields[0] = 'Svar' })
    if (a === 'altadd') {
      const k = +b.dataset.k
      edit(() => altAdd(q, k, ''))
      return $('panel').querySelector(`[data-f="alt"][data-k="${k}"][data-j="${altList(q, k).length - 1}"]`)?.focus()
    }
    if (a === 'altdel') return edit(() => altDel(q, +b.dataset.k, +b.dataset.j))
    if (a === 'mob') { mobile = !mobile; localStorage.setItem('mobilvy', mobile ? '1' : '0'); drawTools(); drawPhone(); return }
    if (a === 'iadd') return edit(() => { q.items.push('') })
    if (a === 'idel') return edit(() => { q.items.splice(+b.dataset.k, 1) })
    if (a === 'iup' || a === 'idown') return edit(() => { const i = +b.dataset.k, j = i + (a === 'iup' ? -1 : 1); [q.items[i], q.items[j]] = [q.items[j], q.items[i]] })
    if (a === 'pairadd') return edit(() => { q.pairs.push({ l: '', li: '', r: '', ri: '' }) })
    if (a === 'pairdel') return edit(() => { q.pairs.splice(+b.dataset.k, 1) })
    if (a === 'fakeadd') return edit(() => { q.fakes.push({ r: '', ri: '' }) })
    if (a === 'fakedel') return edit(() => { q.fakes.splice(+b.dataset.k, 1) })
    if (a === 'pairoff') return edit(() => { const [o, , i] = pairAt(q, b.dataset.k); o[i] = '' })
    if (a === 'scoladd') return edit(() => { q.cols.push(''); segFix(q) })
    if (a === 'scoldel') return edit(() => { const j = +b.dataset.k; q.cols.splice(j, 1); q.facit.forEach(r => r.splice(j, 1)); q.alts?.forEach(r => r.splice(j, 1)); segFix(q) })
    if (a === 'tfright') return edit(() => { q.facit = b.dataset.v })
    if (a === 'tmode') return edit(() => { q.mode = b.dataset.v })
    if (a === 'bzmode') return edit(() => { q.mode = b.dataset.v === 'write' ? 'write' : 'shout' })
    if (a === 'tmrsec') return edit(() => { s.timer = +b.dataset.v })
    if (a === 'oadd') return edit(() => { setRows(q, [...mcRows(q), { t: '', img: '', ok: false }]) })
    if (a === 'odel') return edit(() => { setRows(q, mcRows(q).filter((_, i) => i !== +b.dataset.k)); if (Number(q.pick) > q.options.length) q.pick = q.options.length; placeOptions(s, q.imgs.some(Boolean)) })
    if (a === 'optoff') return edit(() => { const r = mcRows(q); r[+b.dataset.k].img = ''; setRows(q, r); placeOptions(s, q.imgs.some(Boolean)) })
    // Texter och bilder på slajden
    if (a === 'text') return edit(() => { s.items.push(textItem('Skriv här', { size: 4, bold: false, y: 40, h: 20 })); sels = [s.items.length - 1] })
    if (a === 'bgoff') return edit(() => { s.bgImage = null }, 'stage')
    if (a === 'shape') { pop = null; return addCopies([shapeItem(b.dataset.v)]) }
    if (a === 'col') { remember(b.dataset.v); if (FMT.includes(b.dataset.k)) return fmtEdit(() => ({ [b.dataset.k]: b.dataset.v })); return edit(() => setProp(b.dataset.k, b.dataset.v), 'stage') }
    if (a === 'gdir') return FMT.includes(b.dataset.k) ? fmtEdit(() => ({ [b.dataset.k]: b.dataset.v })) : edit(() => setProp(b.dataset.k, b.dataset.v), 'stage')
    if (a === 'stop') { stop = +b.dataset.v; drawTools(); return }
    if (['gk', 'gsw', 'gpre'].includes(a)) return gradient(a, b.dataset.v, b.closest('.cpop').dataset.key)
    if (a === 'bw') return edit(() => setProp('borderW', b.dataset.v), 'stage')
    if (a === 'colnone') return edit(() => { for (const x of free()) if (b.dataset.k === 'border') x.borderW = 0; else { x.fill = null; delete x.fill2; delete x.ga } }, 'stage')
    if (a === 'lock') return toggleLock()
    if (a === 'group') return group()
    if (a === 'ungroup') return ungroup()
    if (a === 'rm') return removePicked()
    // Flera saker behåller sin inbördes ordning när de läggs längst fram eller bak
    if (a === 'front' || a === 'back') return edit(() => {
      const its = picks(), rest = s.items.filter(x => !its.includes(x))
      s.items = a === 'front' ? [...rest, ...its] : [...its, ...rest]
      sels = its.map(x => s.items.indexOf(x))
    }, 'stage')
    if (a === 'center') return edit(() => { const g = bounds(free()), dx = (SW / 2 - g.x - g.w / 2) / SW * 100, dy = (SH / 2 - g.y - g.h / 2) / SH * 100; for (const x of free()) { x.x = round(x.x + dx); x.y = round(x.y + dy) } }, 'stage')
    const it = item(); if (!it) return
    if (a === 'crop') return startCrop()
    if (a === 'cropdone') return endCrop()
    if (a === 'uncrop') return edit(() => { cropping = null; delete it.crop; delete it.mask; it.fit = 'contain' }, 'stage')
    if (a === 'mask') { pop = null; return edit(() => setMask(it, b.dataset.v), 'stage') }
    if (a === 'setshape') { pop = null; return edit(() => { it.shape = b.dataset.v }, 'stage') }
    if (a === 'smaller' || a === 'bigger') return fmtEdit(f => ({ size: round(clamp(f.size * (a === 'bigger' ? 1.15 : 1 / 1.15), 1, 20)) }))
    if (a === 'lh') { pop = null; return edit(() => setProp('lh', b.dataset.v), 'stage') }
    if (a === 'align') { pop = null; return edit(() => { it.align = b.dataset.v }, 'stage') }
    if (a === 'tog' && FMT.includes(b.dataset.v)) { const k = b.dataset.v, f = fmtNow(it), on = !f[k] || f.mixed.has(k); return fmtEdit(() => ({ [k]: on })) }
    if (a === 'tog') return edit(() => { it[b.dataset.v] = !it[b.dataset.v] }, 'stage')
    if (a === 'valign') { pop = null; return edit(() => { it.valign = b.dataset.v }, 'stage') }
    if (a === 'fillslide') return edit(() => { Object.assign(it, FULL, { fit: 'cover' }); delete it.rot }, 'stage')
    if (a === 'fit') return edit(() => { it.fit = b.dataset.v }, 'stage')
  })

  // Dra och släpp slajdarna i listan till vänster
  let dragFrom = null, dragLine = false, spot = null   // spot: var det som dras hamnar, { to, below }
  const thumbs = $('thumbs')
  const clearDrop = () => thumbs.querySelectorAll('.dropbefore, .dropafter, .dragging').forEach(el => el.classList.remove('dropbefore', 'dropafter', 'dragging'))
  thumbs.addEventListener('dragstart', e => {
    const gl = e.target.closest('.gline')
    if (gl) { dragLine = true; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'linje'); gl.classList.add('dragging'); return }
    const th = e.target.closest('.th'); if (!th) return
    dragFrom = +th.dataset.n
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFrom))
    th.classList.add('dragging')
  })
  thumbs.addEventListener('dragover', e => {
    const el = e.target.closest('.th, .gline'); if ((dragFrom == null && !dragLine) || !el) return
    e.preventDefault()
    const r = el.getBoundingClientRect(), gl = el.classList.contains('gline')
    let before = e.clientY < r.top + r.height / 2, th = el, last = false
    // På själva linjen: övre halvan är slajden före, nedre halvan slajden efter
    if (gl) { last = !before && !el.nextElementSibling; th = before || last ? el.previousElementSibling : el.nextElementSibling; before = !before && !last }
    spot = { to: +th.dataset.n + (before ? 0 : 1), below: before || last }
    thumbs.querySelectorAll('.dropbefore, .dropafter').forEach(el => el.classList.remove('dropbefore', 'dropafter'))
    th.classList.add(before ? 'dropbefore' : 'dropafter')
  })
  thumbs.addEventListener('dragend', () => { dragFrom = null; dragLine = false; spot = null; clearDrop() })
  thumbs.addEventListener('drop', e => {
    if ((dragFrom == null && !dragLine) || !spot || !e.target.closest('.th, .gline')) return
    e.preventDefault()
    const { to, below } = spot, s = deck.slides[dragFrom], m = marked(), line = dragLine
    dragFrom = null; dragLine = false; spot = null; clearDrop()
    if (line) { const id = deck.slides[Math.max(1, to) - 1]?.id; if (id && id !== deck.gradeAfter) edit(() => { deck.gradeAfter = id }); return }
    if (m.includes(s)) moveSlides(m, to, below)
    else { multi.clear(); cur = deck.slides.indexOf(s); sels = []; moveSlides([s], to, below); drawAll() }
  })
  // Högerklick på en slajd i listan: här bestämmer man var rättningen börjar
  thumbs.addEventListener('contextmenu', e => {
    const th = e.target.closest('.th, .gline'); if (!th) return
    e.preventDefault(); closeCtx()
    const id = th.dataset.id, here = !id || id === deck.gradeAfter
    openCtx(e, here ? '<button data-a="gloff" role="menuitem">Ta bort linjen där rättningen börjar</button>' : `<button data-a="gline" data-v="${esc(id)}" role="menuitem">Rättningen börjar efter den här</button>`)
  })

  // Skriva i panelen: uppdatera frågan utan att rita om panelen, så markören stannar kvar
  $('panel').addEventListener('focusin', e => { if (e.target.dataset.f) snap() })
  $('panel').addEventListener('input', e => {
    const f = e.target.dataset.f, s = slide(); if (!f || !s) return
    const q = s.q, k = +e.target.dataset.k, v = e.target.value
    if (f === 'transition') { s.transition = v; changed(); drawThumb(cur); return }
    if (f === 'timer') { const n = Math.round(Number(v)); if (n >= 5 && n <= 3600) { s.timer = n; changed(); $('panel').querySelectorAll('.tmrpick button').forEach(x => x.classList.toggle('on', +x.dataset.v === n)) } return }
    if (f === 'timeron') return
    if (f === 'aname') { s.audio[k].name = v; changed(); return }
    const p = pollOf(s)
    if (['plive', 'plink', 'psize'].includes(f)) return   // sparas i change
    if (p && f === 'pq') p.q = v
    if (p?.a && f === 'pa') p.a[k].t = v
    const w = wheelOf(s)
    if (w && f === 'wt') w.f[k].t = v
    if (w && f === 'wc') w.f[k].c = v
    if (w && f === 'wr') w.r = v
    if (w && f === 'wrim') w.rim = v
    if (w && f === 'wbg') { s.bg = v; delete s.bg2; delete s.bgA }
    if (f === 'title') s.title = v
    if (f === 'label') q.label = v
    if (f === 'field') q.fields[k] = v
    if (f === 'facit') q.facit[k] = v
    if (f === 'alt') altList(q, k)[+e.target.dataset.j] = v
    if (f === 'opt') { const r = mcRows(q); r[k].t = v; setRows(q, r) }
    if (['right', 'mmulti', 'mpick', 'mall', 'tn'].includes(f)) return   // sparas i change
    if (f === 'scol') { q.cols[k] = v; drawPanelHead() }
    if (f === 'oitem') q.items[k] = v
    if (f === 'pairt') { const [o, t] = pairAt(q, e.target.dataset.k); o[t] = v }
    if (f === 'sl') { q[e.target.dataset.p] = v; drawSldHint() }
    if (f === 'pn') q[e.target.dataset.p] = v
    if (f === 'bset') q[e.target.dataset.p] = v
    if (f === 'bzans') q.answer = v
    if (f === 'bet') q.bet[e.target.dataset.p] = e.target.dataset.p === 'max' ? Number(v) : v
    if (f === 'tclue') (q.clues ||= [])[k] = v
    if (f === 'tsec') (q.secs ||= [])[k] = v
    if (f === 'sfacit') q.facit[k][+e.target.dataset.j] = v
    if (f === 'srows' || f === 'sany' || f === 'oall') return   // sparas när rutan ändrats klart (change)
    changed(); drawStage(); drawThumb(cur); if (f === 'label') grow(e.target)
  })

  // Para ihop: 'l2' är vänster sida på tredje paret, 'r2' höger sida, 'f0' första falska alternativet. Svarar [raden, textens namn, bildens namn].
  function pairAt(q, key) { const k = +key.slice(1); return key[0] === 'l' ? [q.pairs[k], 'l', 'li'] : [(key[0] === 'f' ? q.fakes : q.pairs)[k], 'r', 'ri'] }

  // Fäst svar: klicka ut rätt punkt på bilden
  $('panel').addEventListener('click', e => {
    const box = e.target.closest('.pinedit.on .pinbox'), q = slide()?.q; if (!box || q?.kind !== 'pin') return
    const b = box.getBoundingClientRect(), r = v => Math.round(Math.max(0, Math.min(100, v)) * 10) / 10
    edit(() => { q.x = r((e.clientX - b.left) / b.width * 100); q.y = r((e.clientY - b.top) / b.height * 100) })
  })
  // Antal rader och valfri ordning: rita om panelen när värdet är klart
  $('panel').addEventListener('change', e => {
    if (e.target.dataset.f === 'pn' || e.target.dataset.f === 'bset') { drawPanel(); return }
    if (e.target.dataset.f === 'timeron') { const s = slide(); if (s) edit(() => { if (e.target.checked) s.timer = 60; else delete s.timer }); return }
    if (e.target.dataset.f === 'timer') { drawPanel(); return }
    const f = e.target.dataset.f, p = pollOf(slide()), key = { plive: 'live', plink: 'link', psize: 'size' }[f]
    if (p && key) return edit(() => { p[key] = e.target.checked })
    const q = slide()?.q; if (!q) return
    if (f === 'srows') edit(() => { q.rows = e.target.value; segFix(q) })
    if (f === 'tn') { edit(() => { q.n = Number(e.target.value); q.clues = Array.from({ length: Math.max(q.n, q.clues?.length || 0) }, (_, i) => q.clues?.[i] || ''); q.ims = [] }); if (q.img) makeBlurs(slide().id) }
    if (f === 'sany') edit(() => { q.any = e.target.checked })
    if (f === 'oall') edit(() => { q.all = e.target.checked })
    // Flerval: rätt svar, och hur frågan räknas
    if (f === 'right') edit(() => { const r = mcRows(q), k = +e.target.dataset.k; r.forEach((x, i) => { x.ok = i === k ? e.target.checked : q.multi && x.ok }); setRows(q, r) })
    if (f === 'mmulti') edit(() => { const r = mcRows(q); if (e.target.checked) q.multi = true; else for (const x of ['multi', 'all', 'pick']) delete q[x]; setRows(q, r) })
    if (f === 'mpick') edit(() => { q.pick = Number(e.target.value) || '' })
    if (f === 'mall') edit(() => { q.all = e.target.checked })
  })
  // Reglage: rita spannen på en linje så att man ser vad som ger poäng
  function drawSldHint() {
    const el = $('sldhint'), q = slide()?.q; if (!el || q?.kind !== 'sld') return
    const z = deckToQuiz(structuredClone(q)), { min, max } = z.layout.slider, [v, g, y] = z.facit
    if (!(min < max) || v == null || v < min || v > max) { el.innerHTML = '<p class="mut">Fyll i från, till och rätt svar så syns spannen här.</p>'; return }
    const pc = x => Math.max(0, Math.min(100, (x - min) / (max - min) * 100)), F = x => sldFmt(z.layout, x)
    const band = (lo, hi, c) => `<div class="bsband ${c}" style="left:${pc(lo)}%;width:${pc(hi) - pc(lo)}%"></div>`
    el.innerHTML = `<div class="bsld mini">${band(v - y, v + y, 'y')}${band(v - g, v + g, 'g')}<div class="bsf" style="left:${pc(v)}%"></div></div>
      <div class="bsends"><span>${esc(F(min))}</span><span>${esc(F(max))}</span></div>
      <p class="mut">${g ? `${esc(F(v - g))} till ${esc(F(v + g))}` : `Exakt ${esc(F(v))}`} ger 1 p.${y > g ? ` ${esc(F(v - y))} till ${esc(F(v + y))} ger ½ p.` : ''} Lagen ser bara reglaget, aldrig spannen.</p>`
  }
  // Kolumnnamnen syns som rubriker i facit-tabellen
  function drawPanelHead() {
    const q = slide()?.q; if (!q || q.kind !== 'seg') return
    $('panel').querySelectorAll('.segtab th:not(:first-child)').forEach((th, j) => { th.textContent = q.cols[j] || '' })
  }

  // Anteckningarnas höjd: dra i handtaget ovanför. Höjden sparas i webbläsaren och gäller alla slajder.
  // Har man inte dragit (noteH = 0) växer rutan med texten som förut.
  const NOTE_MIN = 42, NOTE_KEY = 'anteckningar-hojd'
  let noteH = +localStorage.getItem(NOTE_KEY) || 0
  // Slajden får alltid minst 160 px kvar. På mobil rullar hela sidan, så där räcker det med en del av skärmen.
  function noteMax() {
    if (matchMedia('(max-width:860px)').matches) return Math.round(innerHeight * .6)
    const mid = app.querySelector('.emid'), show = mid.querySelector('.eshow').getBoundingClientRect()
    const bottom = mid.getBoundingClientRect().bottom - parseFloat(getComputedStyle(mid).paddingBottom), gap = $('notes').getBoundingClientRect().top - show.bottom
    return Math.max(NOTE_MIN, Math.floor(bottom - show.top - gap - 160))
  }
  function sizeNotes() {
    const n = $('notes'), max = noteMax()
    if (noteH) n.style.height = `${clamp(noteH, NOTE_MIN, max)}px`
    else grow(n, Math.min(130, max))
    const b = $('nsize'); b.setAttribute('aria-valuemin', NOTE_MIN); b.setAttribute('aria-valuemax', max); b.setAttribute('aria-valuenow', n.offsetHeight)
  }
  function setNoteH(h) {
    noteH = h && clamp(Math.round(h), NOTE_MIN, noteMax())
    if (noteH) localStorage.setItem(NOTE_KEY, noteH); else localStorage.removeItem(NOTE_KEY)
    sizeNotes()
  }
  const nsize = $('nsize')
  let noteDrag = null
  nsize.addEventListener('mousedown', e => e.preventDefault())   // markören stannar i texten man skriver
  nsize.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary) return
    noteDrag = { y: e.clientY, h: $('notes').offsetHeight }
    nsize.setPointerCapture(e.pointerId); nsize.classList.add('on')
  })
  nsize.addEventListener('pointermove', e => { 
    if (!noteDrag) return
    const d = noteDrag.y - e.clientY
    if (noteDrag.moved ||= Math.abs(d) > 2) setNoteH(noteDrag.h + d)   // ett vanligt klick ändrar inget
  })
  nsize.addEventListener('lostpointercapture', () => { noteDrag = null; nsize.classList.remove('on') })
  nsize.addEventListener('dblclick', () => setNoteH(0))
  nsize.addEventListener('keydown', e => {
    const d = { ArrowUp: 24, ArrowDown: -24 }[e.key]; if (!d) return
    e.preventDefault(); e.stopPropagation(); setNoteH($('notes').offsetHeight + d)   // pilarna ska inte byta slajd här
  })
  window.addEventListener('resize', sizeNotes)

  // Anteckningarna: sparas medan man skriver
  $('notes').addEventListener('focus', () => snap())
  $('notes').addEventListener('input', e => { if (slide()) { slide().notes = e.target.value; sizeNotes(); changed() } })

  // ---------- Ändra det som är markerat ----------
  const recent = []   // färgerna man nyss valt, visas först bland prickarna
  const remember = c => { const h = hexOf(c); if (!h) return; const i = recent.indexOf(h); if (i >= 0) recent.splice(i, 1); recent.unshift(h); recent.length = Math.min(recent.length, 8) }
  const ratioOf = i => { const m = elOf(i)?.querySelector('img'); return m?.naturalWidth ? m.naturalWidth / m.naturalHeight : 0 }
  // Videor: "Fyll rutan" gör bara skillnad när rutan har ett annat format än videon, annars finns inga kanter att fylla.
  // YouTube och Vimeo räknas som 16:9. Går formatet inte att läsa visas valet ändå.
  const FULL = { x: 0, y: 0, w: 100, h: 100 }
  const fillsSlide = it => !it.rot && Object.entries(FULL).every(([k, v]) => it[k] === v)
  function hasEdges(it) {
    const q = it.embed ? 16 / 9 : ratioOf(slide().items.indexOf(it)), b = toBox(it)
    return !q || Math.abs(b.w / b.h / q - 1) > 0.01
  }
  // Innan en bild beskärs eller får kant krymps rutan till det som syns, så att inget hoppar
  function toCrop(it) {
    if (it.crop) return true
    const q = ratioOf(slide().items.indexOf(it)); if (!q) { toast('Vänta tills bilden har laddat klart'); return false }
    if (it.fit !== 'cover') Object.assign(it, fitBox(it, q))
    it.crop = { ...CROP0 }
    return true
  }
  function setMask(it, kind) {
    if (!toCrop(it)) return
    if (kind === 'rect') delete it.mask; else it.mask = kind
    if (SHAPES[kind].sq) Object.assign(it, squareBox(it))   // en rund bild ska bli rund, inte oval
  }
  function setProp(f, v) {
    const s = slide()
    if (['bg', 'bg2', 'bgA'].includes(f)) { s[f] = v; return }
    if (FMT.includes(f)) { applyFmt(() => ({ [f]: v })); return }
    for (const it of free()) {
      if (f === 'z') { if (it.crop) it.crop.z = Number(v); continue }
      if (f === 'border' || f === 'borderW') { if (it.type === 'image' && !toCrop(it)) continue }
      it[f] = ['lh', 'borderW', 'rot', 'op'].includes(f) ? Number(v) : v
      if (f === 'border' && !it.borderW) it.borderW = it.type === 'image' ? 5 : 2   // väljer man en kantfärg vill man se kanten
      if (f === 'borderW' && it.borderW && !it.border) it.border = '#ffffff'
      if (f === 'rot') { it.rot = normDeg(it.rot); if (!it.rot) delete it.rot }
      if (f === 'op') { it.op = clamp(it.op, 5, 100); if (it.op === 100) delete it.op }
    }
  }

  // Verktygsraden: ändra direkt medan man drar i färgen eller reglaget, spara en ångra-kopia när man börjar
  let colorSnap = false
  function toolInput(el, v) {
    const f = el.dataset.f
    if (ed && !FMT.includes(f)) endWrite(false)
    if (!colorSnap) { if (ed) edSnap(); else snap(); colorSnap = true }
    setProp(f, v)
    // Färgrutan, hexkoden och reglaget som hör ihop följer med
    both(`[data-f="${f}"]`).forEach(x => { if (x !== el) x.value = x.dataset.hex != null ? v.toUpperCase() : v })
    if (f === 'border') both('[data-a=bw]').forEach(x => x.setAttribute('aria-pressed', Number(x.dataset.v) === picks()[0]?.borderW))
    changed(); if (ed) edDraw(); else if (f.startsWith('bg')) drawStage(); else { redraw(); markPeers(); drawPhone() } drawThumb(cur)
    swatches()
  }
  // Färgprovet på knappen och i färgrutan följer med medan man drar
  function swatches() {
    const of = k => k === 'bg' ? { ...slide(), bg: slide().bg || DEFAULT_BG } : k === 'color' ? fmtNow(item() || {}) : item() || {}
    both('[data-sg]').forEach(x => { const p = paintOf(of(x.dataset.sg), x.dataset.sg); x.style.background = p; x.classList.toggle('none', !p) })
    const key = both('.cpop')[0]?.dataset.key; if (!GRAD[key]) return
    const o = of(key), [a, b, d] = GRAD[key]
    both('[data-sw]').forEach(x => { x.style.background = hexOf(o[x.dataset.sw]) || '' })
    both('.gbar').forEach(x => { x.style.background = `linear-gradient(90deg,${hexOf(o[a])},${hexOf(o[b])})` })
    both('[data-ang]').forEach(x => { x.textContent = `${o[d] ?? 180}°` })
    both('.dirs button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === String(o[d] ?? 180)))
  }
  // Toningar: En färg, Toning eller Rund (gk), byt plats på färgerna (gsw) och färdiga toningar (gpre)
  function gradient(a, v, key) {
    const [k1, k2, kd] = GRAD[key], first = { bg: DEFAULT_BG, fill: '#ffcf33', color: '#ffffff' }[key]
    if (v === '0') stop = 0
    const fn = o => {
      const c1 = hexOf(o[k1]) || first, c2 = hexOf(o[k2]), dir = o[kd] || '180', flat = dir === 'r' ? '180' : dir
      if (a === 'gsw') return { [k1]: c2 || c1, [k2]: c1, [kd]: dir }
      if (a === 'gpre') { const [x, y] = v.split('|'); return { [k1]: x, [k2]: y, [kd]: dir } }
      return v === '0' ? { [k1]: c1, [k2]: '', [kd]: '' } : { [k1]: c1, [k2]: c2 || twin(c1), [kd]: v === 'r' ? 'r' : flat }
    }
    if (key === 'color') return fmtEdit(fn)
    edit(() => { for (const x of key === 'bg' ? [slide()] : free()) for (const [k, val] of Object.entries(fn(x))) if (val) x[k] = val; else delete x[k] }, 'stage')
  }
  for (const root of tools) root.addEventListener('input', e => {
    const el = e.target, f = el.dataset.f; if (!f || f === 'size') return   // storleken gäller när den är färdigskriven
    let v = el.value
    if (el.dataset.hex != null) { v = hexOf(v, false); if (!v) return }   // halvskriven kod
    if (['number', 'range'].includes(el.type) && (v === '' || !Number.isFinite(Number(v)))) return
    toolInput(el, v)
  })
  for (const root of tools) root.addEventListener('change', e => {
    const el = e.target, f = el.dataset.f
    if (el.dataset.hex != null) {
      const v = hexOf(el.value)
      if (!v) { toast('Skriv en hexkod som #FFCF33'); const c = root.querySelector(`input[type=color][data-f="${f}"]`); el.value = c?.value.toUpperCase() || ''; colorSnap = false; return }
      const c = root.querySelector(`input[type=color][data-f="${f}"]`)
      if (c?.value !== v) toolInput(el, v)
      el.value = v.toUpperCase()
    }
    if (f === 'size') { const v = round(clamp(Number(String(el.value).replace(',', '.')) || 0, 0, 20)); if (v >= 1) toolInput(el, v); else el.value = '' }
    colorSnap = false
    if (ed && FMT.includes(f)) setTimeout(() => { if (ed && !toolsDown) edSelect(true) })   // tillbaka till texten
    if (/^#/.test(el.value)) remember(el.value)
    if (ed && el.dataset.fx) endWrite(false)
    if (el.dataset.fx) return edit(() => { for (const it of free()) if (el.checked) it.shadow = true; else delete it.shadow }, 'stage')
    if (el.dataset.autoplay != null) return edit(() => { const it = item(); if (it) it.autoplay = el.checked }, 'stage')
    if (el.dataset.loop != null) return edit(() => { const it = item(); if (it) { if (el.checked) it.loop = true; else delete it.loop } }, 'stage')
    if (['range', 'checkbox'].includes(el.type)) el.blur()   // så att piltangenterna och Delete gäller slajden igen
  })
  for (const root of tools) root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input')) e.target.blur()
    if (e.key === 'Escape' && pop) { e.stopPropagation(); pop = null; drawTools() }
  })
  // Texten i panelen är samma text som på slajden
  let txSnap = false
  $('ipanel').addEventListener('focusin', e => { if (e.target.matches('[data-tx]')) txSnap = false })
  $('ipanel').addEventListener('input', e => {
    const s = slide(), it = item(), v = e.target.value; if (!e.target.matches('[data-tx]') || !it) return
    if (!txSnap) { snap(); txSnap = true }
    const had = !!it.text
    if (it.bind === 'label' && s.q) s.q.label = v; else { if (it.bind === 'title') s.title = v; if (it.bind !== 'title' || kindOf(s) !== 'round') retext(it, v) }
    changed(); redraw(); markPeers(); drawPhone(); drawThumb(cur); grow(e.target)
    if (had !== !!it.text) drawBar()   // en form som fått text får textverktygen
  })

  function removePicked() { if (free().length) edit(() => { const its = free(); slide().items = slide().items.filter(x => !its.includes(x)); sels = []; cropping = null; prune(slide()) }, 'stage') }
  function toggleLock() {
    const its = picks(); if (!its.length) return
    const on = !its.every(x => x.lock)
    edit(() => { for (const x of its) if (on) x.lock = true; else delete x.lock; if (on) sels = [] }, 'stage')
    if (on) toast('Låst. Klicka eller högerklicka på det för att låsa upp.')
  }
  function group() { if (free().length > 1) edit(() => { const g = uid(); for (const x of free()) x.group = g }, 'stage') }
  function ungroup() { if (free().some(x => x.group)) edit(() => { for (const x of free()) delete x.group }, 'stage') }
  // Lägg in kopior av något, en bit bredvid om platsen är upptagen
  function addCopies(list) {
    edit(() => {
      const s = slide(), gs = new Map(), map = new Map(), made = list.map(x => { const c = structuredClone(x); delete c.bind; c.id = uid(); if (x.id && s.items.some(i => i.id === x.id)) map.set(x.id, c.id); delete c.lock; if (c.group) { if (!gs.has(c.group)) gs.set(c.group, uid()); c.group = gs.get(c.group) } return c })
      while (made.some(c => s.items.some(i => i.x === c.x && i.y === c.y))) for (const c of made) { c.x = round(c.x + 3); c.y = round(c.y + 3) }
      sels = made.map((_, k) => s.items.length + k); s.items.push(...made)
      if (s.anim) copyLayers(s.anim, s.anim, map)   // en kopia av något animerat rör sig likadant
    }, 'stage')
  }

  // ---------- Beskära ----------
  function startCrop() {
    const it = item(); if (it?.type !== 'image' || it.lock || !url0(it.src)) return
    const ratio = ratioOf(sels[0]); if (!ratio) { toast('Vänta tills bilden har laddat klart'); return }
    pop = null
    const go = () => { tl.halt(); cropping = { id: it.id, ratio }; if (tl.layerOf(it.id)) drawStage() }
    if (it.crop) { go(); drawSel(); drawTools() } else edit(() => { toCrop(it); go() }, 'stage')
  }
  const url0 = u => /^https:/.test(u || '')
  function endCrop() { if (!cropping) return; cropping = null; pop = null; tl.pose(); drawSel(); drawTools() }

  // ---------- Bilder, ljud och video ----------
  // at: var på slajden bilden ska hamna (procent), annars i mitten
  // Videor läggs i mitten (eller där man släppte dem), i rätt form
  function addVideo(props, ratio = 16 / 9, at = null) {
    edit(() => {
      const s = slide()
      let iw = 60, ih = iw / ratio * 16 / 9
      if (ih > 75) { ih = 75; iw = ih * ratio * 9 / 16 }
      const cx = at?.x ?? 50, cy = at?.y ?? 50
      s.items.push(videoItem({ ...props, w: round(iw), h: round(ih), x: round(clamp(cx - iw / 2, 0, 100 - iw)), y: round(clamp(cy - ih / 2, 0, 100 - ih)) }))
      sels = [s.items.length - 1]
    })
  }
  function placeImage(url, ratio, at) {
    edit(() => {
      const s = slide()
      // Halva slajdens bredd, men aldrig högre än 70 % av höjden. Formen behålls.
      let iw = 50, ih = iw / ratio * 16 / 9
      if (ih > 70) { ih = 70; iw = ih * ratio * 9 / 16 }
      const cx = at?.x ?? 50, cy = at?.y ?? 50
      s.items.push({ type: 'image', src: url, fit: 'contain', w: round(iw), h: round(ih), x: round(clamp(cx - iw / 2, 0, 100 - iw)), y: round(clamp(cy - ih / 2, 0, 100 - ih)) })
      sels = [s.items.length - 1]
    })
  }
  // Biblioteket öppnas från flera knappar. what säger vad filen ska bli på slajden.
  const LIB = {
    img: { what: 'add', tab: 'image' }, aadd: { what: 'add', tab: 'audio' }, vadd: { what: 'add', tab: 'video' },
    bgimg: { what: 'bg', only: 'image', title: 'Välj bakgrundsbild' }, swapimg: { what: 'swap', only: 'image', title: 'Byt bild' }, pinimg: { what: 'pin', only: 'image', title: 'Välj bild till frågan' },
    optimg: { what: 'opt', only: 'image', title: 'Välj bild till alternativet' },
    trapimg: { what: 'trapimg', only: 'image', title: 'Välj bild till trappan' }, trapsnd: { what: 'trapsnd', only: 'audio', title: 'Välj låt till trappan' },
    pairimg: { what: 'pair', only: 'image', title: 'Välj bild' }
  }
  const library = createLibrary({
    dlg: $('mlib'), before: flush, onPick: useMedia, onFiles: uploadFiles,
    onLink: (text, to) => { const v = parseVideoLink(text); if (!v) return false; if (toSlide(to)) addVideo({ embed: v }, 16 / 9, to.at); return true }
  })
  // En GIF blir en vanlig bild på slajden, men med länken till Klipy i stället för en egen fil
  // Alla frågor och facit i en lista. När fönstret stängs ritas slajden och panelen om med det nya facit.
  const facits = createFacitList({ dlg: $('fadlg'), slides: () => deck.slides, locked: started, snap, changed, onClose: () => drawAll(),
    go: id => { const i = deck.slides.findIndex(x => x.id === id); if (i >= 0) goTo(i) } })
  const gifs = createGifs({ dlg: $('gifs'), onPick: (g, to) => { if (toSlide(to, 'Slajden finns inte kvar')) placeImage(g.url, g.ratio) } })
  // Trappan: gör de suddiga stegen av bilden. Slajden kan ha ändrats under tiden, så frågan letas upp igen efteråt.
  async function makeBlurs(sid) {
    const find = () => deck.slides.find(x => x.id === sid)?.q, q = find(), img = q?.img, n = q && trapN(q)
    if (q?.kind !== 'trap' || !img) return
    let ims = null
    try { ims = await blurSteps(img, n) } catch { toast('Det gick inte att göra bilden suddig. Ladda upp den från datorn i stället.') }
    const now = find()
    if (now?.kind !== 'trap' || now.img !== img || trapN(now) !== n) return
    if (ims) now.ims = ims; else now.img = ''
    changed(); drawAll()
  }
  function openLib(a, k) {
    if (!slide()) return
    const { what, ...o } = LIB[a]; pop = null; drawTools()
    library.open({ what, sid: slide().id, iid: item()?.id, k }, o)
  }
  // Tillbaka till slajden man började på. Under uppladdningen kan man ha bytt slajd, eller den andra värden tagit bort den.
  function toSlide(to, gone = 'Slajden finns inte kvar, men filen ligger i biblioteket') {
    const i = deck.slides.findIndex(x => x.id === to.sid)
    if (i < 0) { toast(gone); return null }
    if (i !== cur) goTo(i)
    return slide()
  }
  // Lägg en fil från biblioteket (eller en nyss uppladdad) på slajden
  // to: { what, sid, iid, at }  at är var man släppte den, i procent
  async function useMedia(m, to) {
    const pic = m.kind === 'image' ? m.url : m.kind === 'video' ? m.poster : null
    let ratio = 0
    if (pic) try { const i = await loadImage(pic); ratio = i.naturalWidth / i.naturalHeight } catch {}
    const s = deck.slides.find(x => x.id === to.sid)
    if (to.what === 'swap' && !s?.items.some(x => x.id === to.iid)) return toast('Bilden som skulle bytas finns inte kvar')
    if (to.what === 'pin' && s && (s.q?.kind !== 'pin' || locked(s))) return toast('Frågan går inte att ändra längre')
    if (['trapimg', 'trapsnd'].includes(to.what) && s && (s.q?.kind !== 'trap' || locked(s))) return toast('Frågan går inte att ändra längre')
    if (to.what === 'opt' && s && (s.q?.kind !== 'mc' || locked(s))) return toast('Frågan går inte att ändra längre')
    if (to.what === 'pair' && s && (s.q?.kind !== 'pair' || locked(s) || !pairAt(s.q, to.k)[0])) return toast('Frågan går inte att ändra längre')
    if (!toSlide(to)) return
    // Para ihop: kommer det flera bilder på en gång fyller de samma sida på raderna efter
    if (to.what === 'pair') {
      const q = slide().q, side = to.k[0], list = side === 'f' ? q.fakes : q.pairs, i = side === 'l' ? 'li' : 'ri'
      let k = +to.k.slice(1)
      if (to.next) { k = list.findIndex((p, j) => j > k && !p[i]); if (k < 0) return toast('Det finns ingen tom ruta för bilden. Lägg till ett par först.') }
      to.k = side + k; to.next = true
      return edit(() => { list[k][i] = m.url })
    }
    // Bild till ett svarsalternativ. Kommer det flera bilder på en gång fyller de raderna efter, de som saknar bild.
    if (to.what === 'opt') {
      const q = slide().q, rows = mcRows(q)
      let k = to.k
      if (to.next) { k = rows.findIndex((r, i) => i > to.k && !r.img && !r.t.trim()); if (k < 0) k = rows.length }
      if (k >= MC_MAX) return toast(`Högst ${MC_MAX} alternativ per fråga`)
      to.k = k; to.next = true
      return edit(() => { if (rows[k]) rows[k].img = m.url; else rows.push({ t: '', img: m.url, ok: false }); setRows(q, rows); placeOptions(slide(), true) })
    }
    if (to.what === 'bg') return edit(() => { slide().bgImage = m.url }, 'stage')
    if (to.what === 'swap') return edit(() => { const x = slide().items.find(z => z.id === to.iid); x.src = m.url; delete x.crop })
    if (to.what === 'trapimg') { edit(() => { Object.assign(slide().q, { img: m.url, ims: [] }) }); return makeBlurs(to.sid) }
    if (to.what === 'trapsnd') return edit(() => { slide().q.snd = { url: m.url, name: m.name || 'Låten' } })
    if (to.what === 'pin') return edit(() => { Object.assign(slide().q, { img: m.url, ar: Math.round(1000 / (ratio || 1)) / 1000, x: null, y: null }) })
    if (m.kind === 'image') return placeImage(m.url, ratio || 1.5, to.at)
    if (m.kind === 'video') return addVideo({ src: m.url, poster: m.poster, name: m.name }, ratio || 16 / 9, to.at)
    edit(() => { (slide().audio ||= []).push({ id: uid(), url: m.url, name: m.name || 'Ljud' }) })
  }
  // Ladda upp filer en i taget och lägg dem på slajden. Finns en fil redan i biblioteket används den.
  const upl = []   // en rad per pågående uppladdning
  const drawUpl = () => { const t = upl.map(u => u.t).filter(Boolean); $('upl').hidden = !t.length; $('upl').innerHTML = t.map(x => `<span>${esc(x)}</span>`).join('') }
  async function uploadFiles(files, to) {
    const row = { t: '' }; upl.push(row)
    const step = t => { row.t = t; drawUpl() }
    for (const [i, file] of files.entries()) {
      try {
        const m = await uploadMedia(file, quiz.id, { only: LIB_ONLY[to.what], folder: to.folder, onStep: t => step(files.length > 1 ? `${i + 1} av ${files.length}: ${t}` : t) })
        await useMedia(m, to)
        if (m.known) toast(`${m.name || 'Filen'} fanns redan i biblioteket, så den behövde inte laddas upp igen`)
      } catch (err) { toast(nice(err)) }
    }
    upl.splice(upl.indexOf(row), 1); drawUpl()
  }
  const LIB_ONLY = { bg: 'image', swap: 'image', pin: 'image', opt: 'image', pair: 'image', trapimg: 'image', trapsnd: 'audio' }
  window.addEventListener('beforeunload', e => { if (upl.length) e.preventDefault() })
  const dropFiles = (files, at = null) => uploadFiles(files, { what: 'add', sid: slide().id, at })

  // Dra in filer från datorn, eller en bild från en annan webbsida
  const stagePos = e => { const r = $('stage').querySelector('.stage')?.getBoundingClientRect(); return r ? { x: clamp((e.clientX - r.left) / r.width * 100, 0, 100), y: clamp((e.clientY - r.top) / r.height * 100, 0, 100) } : null }
  $('stage').addEventListener('dragover', e => {
    if (dragFrom != null || !slide()) return
    const t = [...e.dataTransfer.types]
    if (t.includes('Files') || t.includes('text/uri-list') || t.includes('text/html')) { e.preventDefault(); $('stage').classList.add('dropping') }
  })
  $('stage').addEventListener('dragleave', () => $('stage').classList.remove('dropping'))
  $('stage').addEventListener('drop', async e => {
    $('stage').classList.remove('dropping')
    if (dragFrom != null || !slide()) return
    e.preventDefault()
    const files = [...e.dataTransfer.files].filter(kindOfFile)
    if (files.length) return dropFiles(files, stagePos(e))
    const link = parseVideoLink(e.dataTransfer.getData('text/uri-list').split('\n').find(l => l && !l.startsWith('#')) || e.dataTransfer.getData('text/plain'))
    if (link) return addVideo({ embed: link }, 16 / 9, stagePos(e))
    const at = stagePos(e), url = droppedUrl(e)
    if (!url) { toast('Det där gick inte att använda som bild'); return }
    await imageFromWeb(url, at)
  })
  // Bildens adress när den dras från en annan webbsida
  function droppedUrl(e) {
    const src = e.dataTransfer.getData('text/html').match(/<img[^>]+src="([^"]+)"/i)?.[1]
    return (src || e.dataTransfer.getData('text/uri-list').split('\n').find(l => l && !l.startsWith('#')) || '').trim().replace(/&amp;/g, '&')
  }
  // Släpp en eller flera bilder på ett svarsalternativ i panelen
  const mcRow = e => { const r = e.target.closest?.('.mcrow'); return r && dragFrom == null && !dragLine && ['mc', 'pair'].includes(slide()?.q?.kind) && !locked(slide()) ? r : null }
  const mcClear = () => $('panel').querySelectorAll('.mcrow.over').forEach(x => x.classList.remove('over'))
  $('panel').addEventListener('dragover', e => {
    const r = mcRow(e), t = [...e.dataTransfer.types]; mcClear()
    if (r && (t.includes('Files') || t.includes('text/uri-list') || t.includes('text/html'))) { e.preventDefault(); r.classList.add('over') }
  })
  $('panel').addEventListener('dragleave', mcClear)
  $('panel').addEventListener('drop', async e => {
    const r = mcRow(e); mcClear(); if (!r) return
    const files = [...e.dataTransfer.files].filter(f => kindOfFile(f) === 'image'), url = droppedUrl(e)
    if (!files.length && !url) return
    e.preventDefault()
    const to = slide().q.kind === 'pair' ? { what: 'pair', sid: slide().id, k: r.dataset.row } : { what: 'opt', sid: slide().id, k: +r.dataset.row }
    if (files.length) return uploadFiles(files, to)
    await imageFromWeb(url, null, to)
  })
  // Hämta bilden och lägg den i appens egen bildmapp, så kvällen inte hänger på en annan webbplats.
  // Vissa webbplatser tillåter inte det. Då används länken direkt, med en varning.
  const webName = u => { try { const n = u.startsWith('data:') ? '' : decodeURIComponent(new URL(u).pathname.split('/').pop()); return /[a-zåäö]{3}/i.test(n) && n.length < 80 ? n : 'bild' } catch { return 'bild' } }
  // to: ett svarsalternativ. Där används aldrig länken direkt, för adressen kan avslöja svaret för lagen.
  async function imageFromWeb(url, at, to = null) {
    const put = b => { const f = [new File([b], webName(url), { type: b.type })]; return to ? uploadFiles(f, to) : dropFiles(f, at) }
    if (url.startsWith('data:image/')) return put(await (await fetch(url)).blob())
    if (!/^https:\/\//.test(url)) { toast('Bara bilder från https-adresser går att använda'); return }
    $('saved').textContent = 'Hämtar bilden…'
    try {
      const r = await fetch(url, { mode: 'cors' }); if (!r.ok) throw new Error()
      const b = await r.blob(); if (!b.type.startsWith('image/')) throw new Error()
      return put(b)
    } catch {
      if (to) { toast('Den webbsidan låter oss inte hämta bilden. Spara den på datorn och dra in filen i stället.'); $('saved').textContent = 'Allt är sparat'; return }
      const img = new Image()
      img.onload = () => { placeImage(url, img.naturalWidth / img.naturalHeight || 1.5, at); toast('Bilden länkas från en annan webbplats. Spara den på datorn och dra in filen om den ska vara säker under kvällen.') }
      img.onerror = () => { toast('Bilden gick inte att hämta. Spara den på datorn och dra in filen istället.'); $('saved').textContent = 'Allt är sparat' }
      img.src = url
    }
  }

  // ---------- Kopiera, klipp ut och klistra in ----------
  // Urklippet sparas i webbläsaren, så det fungerar mellan slajdar och mellan quiz.
  // I datorns urklipp läggs en markör, så vi vet att det är vår text eller bild som ska klistras in.
  const MARK = 'quizappen-urklipp:'
  const typing = () => editing || $('edlg').open || (library.isOpen || gifs.isOpen || facits.isOpen) || document.activeElement?.closest?.('input, textarea, select, [contenteditable]')
  function copyItem(cut) {
    const its = picks(); if (!its.length) return null
    const c = its.map(x => { const k = structuredClone(x); delete k.bind; return k })
    localStorage.setItem('quiz-urklipp', JSON.stringify(c))
    if (cut) removePicked()
    return MARK + (c.length === 1 && c[0].text || (c.length > 1 ? `${c.length} saker` : 'bild'))
  }
  function pasteItem() {
    let c; try { c = JSON.parse(localStorage.getItem('quiz-urklipp')) } catch {}
    if (!c || !slide()) return false
    addCopies(Array.isArray(c) ? c : [c])
    return true
  }
  // Har man senast klickat i tidslinjen gäller tangenterna keyframes (src/timeline.js)
  const keysClip = (e, cut) => { if (typing() || !tl.active) return false; e.preventDefault(); const text = tl.copy(cut); if (text) e.clipboardData.setData('text/plain', text); return true }
  // Från menyn finns ingen händelse att lägga markören i
  const markClip = text => { if (text) navigator.clipboard?.writeText(text).catch(() => {}) }
  document.addEventListener('copy', e => { if (keysClip(e, false) || typing() || !sels.length) return; e.preventDefault(); e.clipboardData.setData('text/plain', copyItem(false)); toast('Kopierat') })
  document.addEventListener('cut', e => { if (keysClip(e, true) || typing() || !sels.length) return; e.preventDefault(); e.clipboardData.setData('text/plain', copyItem(true)) })
  document.addEventListener('paste', e => {
    if (typing() || !slide()) return
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'))
    const text = e.clipboardData?.getData('text/plain') || '', html = e.clipboardData?.getData('text/html') || ''
    e.preventDefault()
    if (file) return dropFiles([file])                            // en bild man kopierat, t.ex. ett skivomslag
    if (tl.owns(text)) return tl.paste()                        // keyframes från tidslinjen
    if (text.startsWith(MARK) && tl.active) return toast('Du har kopierat något på slajden. Klicka på slajden för att klistra in det där.')
    if (text.startsWith(MARK)) return pasteItem()               // något man kopierat här i appen
    const src = html.match(/<img[^>]+src="([^"]+)"/i)?.[1]
    if (src) return imageFromWeb(src.replace(/&amp;/g, '&'))    // en bild kopierad från en webbsida
    const link = parseVideoLink(text)
    if (link) return addVideo({ embed: link })                  // en YouTube- eller Vimeo-länk blir en video
    if (text.trim()) edit(() => { slide().items.push(textItem(text.trim(), { size: 4, bold: false, y: 40, h: 20 })); sels = [slide().items.length - 1] }, 'stage')
  })

  // ---------- Högerklicksmenyn ----------
  function closeCtx() { $('ctx')?.remove() }
  let ctxAt = 0
  function openCtx(e, html) {
    ctxAt = performance.now()
    document.body.insertAdjacentHTML('beforeend', `<div id="ctx" class="ctx" role="menu" style="left:${e.clientX}px;top:${e.clientY}px">${html}</div>`)
    // Håll menyn innanför fönstret
    const m = $('ctx'), r = m.getBoundingClientRect()
    if (r.right > innerWidth) m.style.left = `${innerWidth - r.width - 8}px`
    if (r.bottom > innerHeight) m.style.top = `${innerHeight - r.height - 8}px`
    m.querySelector('button:not(:disabled)')?.focus()
  }
  $('stage').addEventListener('contextmenu', e => {
    if (!slide() || editing) return
    e.preventDefault(); tl.halt()
    let el = e.target.closest('.si')
    if (el && lockedBy(slide().items[+el.dataset.i])) el = null   // den andra värden har den markerad
    endCrop()
    if (el) { if (!sels.includes(+el.dataset.i)) pick(members(+el.dataset.i)); drawSel(); drawTools() } else if (sels.length) { sels = []; drawSel(); drawTools() }
    const has = !!localStorage.getItem('quiz-urklipp'), its = picks(), it = its[0], lk = its.length && its.every(x => x.lock)
    closeCtx()
    openCtx(e, `
      ${it && !lk && tl.open ? `<div class="ckeys">${tl.addMenu()}</div><hr>` : ''}${it ? `${lk ? '' : '<button data-a="cut" role="menuitem">Klipp ut<kbd>Ctrl+X</kbd></button>'}<button data-a="copy" role="menuitem">Kopiera<kbd>Ctrl+C</kbd></button>` : ''}
      <button data-a="paste" role="menuitem" ${has ? '' : 'disabled'}>Klistra in<kbd>Ctrl+V</kbd></button>
      ${lk ? '<hr><button data-a="lock" role="menuitem">🔓 Lås upp</button>' : it ? `<button data-a="dupitem" role="menuitem">Duplicera<kbd>Ctrl+D</kbd></button><hr>
        ${its.length === 1 && it.type === 'image' ? '<button data-a="crop" role="menuitem">Beskär</button>' : ''}
        ${its.length > 1 ? its.every(x => x.group && x.group === it.group) ? '<button data-a="ungroup" role="menuitem">Dela upp gruppen<kbd>Ctrl+Skift+G</kbd></button>' : '<button data-a="group" role="menuitem">Gruppera<kbd>Ctrl+G</kbd></button>' : ''}
        <button data-a="lock" role="menuitem">Lås</button><hr>
        <button data-a="front" role="menuitem">Lägg längst fram</button>${its.length === 1 ? `<button data-a="forward" role="menuitem">Flytta framåt</button>
        <button data-a="backward" role="menuitem">Flytta bakåt</button>` : ''}<button data-a="back" role="menuitem">Lägg längst bak</button><hr>
        <button data-a="rm" role="menuitem" class="danger">Ta bort<kbd>Delete</kbd></button>`
      : '<hr><button data-a="text" role="menuitem">Ny text här</button>'}`)
  })
  document.addEventListener('click', e => {
    const b = e.target.closest('#ctx [data-a]')
    if (!b) { if (!e.target.closest('#ctx')) closeCtx(); return }
    const a = b.dataset.a, s = slide(), it = item()
    closeCtx()
    if (a.startsWith('t-')) return tl.act(a.slice(2), b.dataset.v, b)
    if (a === 'gline') return edit(() => { deck.gradeAfter = b.dataset.v })
    if (a === 'gloff') return edit(() => { delete deck.gradeAfter })
    if (a === 'copy') { markClip(copyItem(false)); toast('Kopierat') }
    if (a === 'cut') markClip(copyItem(true))
    if (a === 'paste') pasteItem()
    if (a === 'dupitem') addCopies(picks())
    const sel = sels[0]
    if (a === 'forward' && it && sel < s.items.length - 1) edit(() => { [s.items[sel], s.items[sel + 1]] = [s.items[sel + 1], s.items[sel]]; sels = [sel + 1] }, 'stage')
    if (a === 'backward' && it && sel > 0) edit(() => { [s.items[sel], s.items[sel - 1]] = [s.items[sel - 1], s.items[sel]]; sels = [sel - 1] }, 'stage')
    if (a === 'lock') toggleLock()
    if (a === 'group') group()
    if (a === 'ungroup') ungroup()
    if (a === 'crop') startCrop()
    if (['front', 'back', 'rm', 'text'].includes(a)) app.querySelector(`#tools [data-a="${a}"]`)?.click()
  })
  window.addEventListener('blur', closeCtx)
  // Rullning stänger menyn, men inte den som blev kvar precis när menyn öppnades
  window.addEventListener('scroll', () => { if (performance.now() - ctxAt > 200) closeCtx() }, true)

  // ---------- Zooma i arbetsytan ----------
  // 100 % är hela slajden i sin ram (#zview). Inzoomat är ramen lika stor och slajden (#stage) större än den.
  // Utzoomat krymper slajden, och det som ligger utanför den syns runt om. Slajden får på riktigt en annan
  // bredd (ingen transform), så allt som räknar om muspekaren till en plats på slajden stämmer som vanligt.
  // Zoomen gäller bara den här fliken: den sparas inte och skickas inte till någon annan.
  const Z_MIN = 0.25, Z_MAX = 4, Z_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
  const fit = $('fit'), zview = $('zview')
  let zoom = 1, zraw = 1, zx = 0.5, zy = 0.5   // zx, zy: punkten på slajden (0–1) som ligger mitt i ramen
  let hand = null, panning = null              // mellanslag är nertryckt, och draget som flyttar slajden
  function drawZoom() {
    const m = 0.5 / zoom, st = $('stage').style
    zx = zoom > 1 ? clamp(zx, m, 1 - m) : 0.5; zy = zoom > 1 ? clamp(zy, m, 1 - m) : 0.5
    st.width = `${zoom * 100}%`; st.left = `${(0.5 - zx * zoom) * 100}%`; st.top = `${(0.5 - zy * zoom) * 100}%`
    fit.classList.toggle('zin', zoom > 1); fit.classList.toggle('zout', zoom < 1)
    const b = $('zoom').querySelectorAll('button')
    b[0].disabled = zoom <= Z_MIN; b[2].disabled = zoom >= Z_MAX
    b[1].textContent = `${Math.round(zoom * 100)} %`; b[1].classList.toggle('on', zoom !== 1)
  }
  // at: platsen i ramen (0–1) som ska ligga still, till exempel under muspekaren
  function setZoom(z, at = [0.5, 0.5]) {
    if (drag || panning || !slide()) return
    z = clamp(z, Z_MIN, Z_MAX)
    const d = 1 / zoom - 1 / z
    zx += (at[0] - 0.5) * d; zy += (at[1] - 0.5) * d
    zoom = zraw = z; drawZoom()
  }
  // Knapparna och tangenterna går ett steg i taget. Är något markerat zoomar man in mot det.
  function stepZoom(dir) {
    const z = dir > 0 ? Z_STEPS.find(v => v > zoom + 0.001) : Z_STEPS.findLast(v => v < zoom - 0.001)
    if (!z) return
    const its = picks()
    if (dir > 0 && z > 1 && its.length && !drag && !panning) { const b = bounds(its.map(tl.at)); zx = (b.x + b.w / 2) / SW; zy = (b.y + b.h / 2) / SH }
    setZoom(z)
  }
  // Nyp och Ctrl+rulla går steglöst men fastnar lite vid 100 %
  function smoothZoom(raw, e) {
    const r = zview.getBoundingClientRect(); raw = clamp(raw, Z_MIN, Z_MAX)
    setZoom(Math.abs(raw - 1) < 0.04 ? 1 : raw, [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height])
    zraw = raw
  }
  function panBy(dx, dy) { zx += dx / (zview.clientWidth * zoom); zy += dy / (zview.clientHeight * zoom); drawZoom() }
  $('zoom').addEventListener('mousedown', e => e.preventDefault())   // markören stannar i texten, och mellanslag hamnar inte på knappen
  $('zoom').addEventListener('click', e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'z1') setZoom(1); else if (a) stepZoom(a === 'zi' ? 1 : -1) })
  fit.addEventListener('wheel', e => {
    const px = e.deltaMode === 1 ? 16 : 1
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); smoothZoom(zraw * Math.exp(-clamp(e.deltaY * px, -25, 25) / 100), e) }
    else if (zoom > 1 && !cropping && !drag && !panning) { e.preventDefault(); panBy(e.deltaX * px, e.deltaY * px) }
  }, { passive: false })
  // Safari på Mac har egna händelser för att nypa på styrplattan
  let pinch0 = 1
  fit.addEventListener('gesturestart', e => { e.preventDefault(); pinch0 = zraw })
  fit.addEventListener('gesturechange', e => { e.preventDefault(); smoothZoom(pinch0 * e.scale, e) })
  // Flytta runt: håll mellanslag (eller mittknappen) och dra. Med fingret: dra på en tom yta.
  const canPan = e => zoom > 1 && !drag && !editing && (hand || e.button === 1 || (e.pointerType === 'touch' && !cropping && !e.target.closest('.si:not(.lockd), .hdl')))
  fit.addEventListener('pointerdown', e => {
    if (panning) { e.stopPropagation(); return }
    if (!canPan(e)) return
    e.preventDefault(); e.stopPropagation()
    panning = { id: e.pointerId, x: e.clientX, y: e.clientY, tap: e.pointerType === 'touch', d: 0 }
    if (hand) hand.used = true
    try { fit.setPointerCapture(e.pointerId) } catch {}
    fit.classList.add('grab')
  }, true)
  window.addEventListener('pointermove', e => {
    const p = panning; if (e.pointerId !== p?.id) return
    const dx = p.x - e.clientX, dy = p.y - e.clientY
    p.x = e.clientX; p.y = e.clientY; p.d += Math.hypot(dx, dy); panBy(dx, dy)
  })
  const endPan = e => {
    const p = panning; if (e.pointerId !== p?.id) return
    panning = null; fit.classList.remove('grab')
    if (p.tap && p.d < 6 && sels.length) desel()   // ett tryck på en tom yta avmarkerar, som annars
  }
  window.addEventListener('pointerup', endPan)
  window.addEventListener('pointercancel', endPan)
  const dropHand = () => { hand = null; fit.classList.remove('hand') }
  document.addEventListener('keyup', e => {
    if (e.key !== ' ' || !hand) return
    const h = hand; dropHand()
    if (h.used) e.preventDefault()   // annars trycks knappen som har fokus
    else if (!h.btn && Date.now() - h.at < 400) tl.key(e)   // ett kort tryck spelar tidslinjen som vanligt
  })
  window.addEventListener('blur', dropHand)
  drawZoom()

  // ---------- Markera, dra, ändra storlek och skriva ----------
  const stage = $('stage')
  let drag = null
  const NEAR = 7   // så många skärmpixlar bort snäpper det mot en hjälplinje. Håll ner Alt för att slippa.
  const press = e => {
    if (editing || drag || e.button !== 0 || !slide()) return   // högerklick sköts av menyn
    if (tl.press(e)) return   // animationen spelas: trycket pausar eller fortsätter
    const its = slide().items, h = e.target.dataset?.h, add = e.ctrlKey || e.metaKey || e.shiftKey
    const el = e.target.closest('.si'), i = el ? +el.dataset.i : -1, one = item()
    const start = (mode, more = {}) => {
      const r = stage.querySelector('.stage').getBoundingClientRect(), k = SW / r.width
      const others = its.filter((x, n) => !sels.includes(n))
      drag = { mode, id: e.pointerId, sx: e.clientX, sy: e.clientY, k, r, targets: snapTargets(others.map(tl.at)), moved: false, ...more }
      if (mode !== 'marquee') e.preventDefault()
    }
    if (h?.startsWith('t-')) { const key = tl.grab(h.slice(2)); return key && start('key', { key }) }
    if (h && one) {
      if (h === 'rot') { const b = bounds([one]); return start('rot', { it: one, from: structuredClone(one), c: [b.x + b.w / 2, b.y + b.h / 2] }) }
      if (h[0] === 'l') return start('line', { it: one, end: +h[1], ends: lineEnds(one) })
      const [hx, hy] = h.split(',').map(Number)
      return start(cropping ? 'frame' : 'size', { it: one, from: structuredClone(one), hx, hy })
    }
    if (cropping) {
      if (e.target.closest('.ghost') || i === sels[0]) return start('pan', { it: one, from: structuredClone(one) })
      endCrop()
    }
    const it = its[i]
    // På en tom yta (eller något låst): dra en ruta för att markera flera
    if (!it || it.lock) {
      if (e.pointerType === 'touch') { pick(it ? members(i) : []); drawSel(); drawTools(); return }
      return start('marquee', { add, keep: add ? [...sels] : [], hit: it ? i : -1 })
    }
    const group = members(i), lk = group.map(n => lockedBy(its[n])).find(Boolean)
    if (lk) { toast(`${lk.name} jobbar med den här just nu`); return }
    const had = sels.includes(i)
    if (add) pick(had ? sels.filter(n => !group.includes(n)) : [...sels.filter(n => !its[n].lock), ...group])
    else if (!had) pick(group)
    drawSel(); drawTools()
    if (add && had) return
    const list = free(), key = tl.grab('pos')
    if (key) {   // animerat: det man drar blir en keyframe. Lagets egen plats är också en hjälplinje.
      start('move', { key, b: bounds(list.map(tl.at)), only: had && !add ? group : null })
      const home = bounds(list); drag.targets.xs.push(home.x, home.x + home.w / 2); drag.targets.ys.push(home.y, home.y + home.h / 2)
      return
    }
    start('move', { list: list.map(x => ({ it: x, x: x.x, y: x.y })), b: bounds(list), only: had && !add ? group : null })
  }
  stage.addEventListener('pointerdown', press)
  // Utzoomat går det att dra en ruta från ytan runt slajden också, för att nå det som ligger utanför
  fit.addEventListener('pointerdown', e => { if (zoom < 1 && !stage.contains(e.target) && e.pointerType !== 'touch') press(e) })
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return
    const d = drag, dx = (e.clientX - d.sx) * d.k, dy = (e.clientY - d.sy) * d.k
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return
      d.moved = true; try { stage.setPointerCapture(e.pointerId) } catch {}
      if (d.mode !== 'marquee') snap()
    }
    const near = e.altKey ? 0 : NEAR * d.k, T = d.targets
    if (d.mode === 'marquee') {
      const x = (d.sx - d.r.left) * d.k, y = (d.sy - d.r.top) * d.k
      marquee = { x: Math.min(x, x + dx), y: Math.min(y, y + dy), w: Math.abs(dx), h: Math.abs(dy) }
      const m = marquee, hit = slide().items.flatMap((it, i) => { const b = bounds([tl.at(it)]); return !it.lock && b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y ? members(i) : [] })
      pick([...d.keep, ...hit].filter(i => !slide().items[i]?.lock && !members(i).some(n => lockedBy(slide().items[n]))))
      drawSel(); return
    }
    if (d.mode === 'move') {
      let mx = dx, my = dy
      const b = d.b
      if (e.shiftKey) { if (Math.abs(mx) > Math.abs(my)) my = 0; else mx = 0 }   // Skift: rakt i sidled eller höjdled
      if (!d.key) mx = clamp(mx, 48 - b.w - b.x, SW - 48 - b.x)
      if (!d.key) my = clamp(my, 48 - b.h - b.y, SH - 48 - b.y)
      const vx = m => [b.x + m, b.x + b.w / 2 + m, b.x + b.w + m], vy = m => [b.y + m, b.y + b.h / 2 + m, b.y + b.h + m]
      if (!(e.shiftKey && !mx)) mx += nearest(vx(mx), T.xs, near)
      if (!(e.shiftKey && !my)) my += nearest(vy(my), T.ys, near)
      guides = near ? { xs: onLines(vx(mx), T.xs), ys: onLines(vy(my), T.ys) } : null
      if (d.key) { tl.pull(d.key, [mx / SW * 100, my / SH * 100]); drawSel(); live(); return }
      for (const q of d.list) { q.it.x = round(q.x + mx / SW * 100); q.it.y = round(q.y + my / SH * 100) }
    }
    if (d.mode === 'key') {
      const p = (x, y) => [(x - d.r.left) / d.r.width * 100, (y - d.r.top) / d.r.height * 100]
      tl.pull(d.key, [p(d.sx, d.sy), p(e.clientX, e.clientY)]); drawSel(); live(); return
    }
    if (d.mode === 'size') {
      let mx = dx, my = dy; guides = null
      const pic = d.it.type === 'image' || d.it.type === 'video', keep = pic ? !e.shiftKey : e.shiftKey
      if (!d.from.rot && near) {
        const b = toBox(d.from), ex = d.hx > 0 ? b.x + b.w : b.x, ey = d.hy > 0 ? b.y + b.h : b.y
        if (d.hx) mx += nearest([ex + mx], T.xs, near)
        if (d.hy && !(keep && d.hx)) my += nearest([ey + my], T.ys, near)
      }
      Object.assign(d.it, resize(d.from, d.hx, d.hy, mx, my, keep))
      if (!d.from.rot && near) { const b = toBox(d.it); guides = { xs: d.hx ? onLines([d.hx > 0 ? b.x + b.w : b.x], T.xs) : [], ys: d.hy ? onLines([d.hy > 0 ? b.y + b.h : b.y], T.ys) : [] } }
    }
    if (d.mode === 'rot') {
      const at = (x, y) => Math.atan2((y - d.r.top) * d.k - d.c[1], (x - d.r.left) * d.k - d.c[0]) * 180 / Math.PI
      let v = normDeg((d.from.rot || 0) + at(e.clientX, e.clientY) - at(d.sx, d.sy))
      const step = e.shiftKey ? 15 : 45, q = Math.round(v / step) * step
      v = e.shiftKey || (near && Math.abs(v - q) < 4) ? q : Math.round(v)
      if (normDeg(v)) d.it.rot = normDeg(v); else delete d.it.rot
    }
    if (d.mode === 'line') {
      const fix = d.ends[1 - d.end], p = [d.ends[d.end][0] + dx, d.ends[d.end][1] + dy]
      guides = null
      if (e.shiftKey) {   // Skift: jämna vinklar
        const a = Math.round(Math.atan2(p[1] - fix[1], p[0] - fix[0]) / rad(15)) * rad(15), l = Math.hypot(p[0] - fix[0], p[1] - fix[1])
        p[0] = fix[0] + Math.cos(a) * l; p[1] = fix[1] + Math.sin(a) * l
      } else if (near) {
        const xs = [...T.xs, fix[0]], ys = [...T.ys, fix[1]]
        p[0] += nearest([p[0]], xs, near); p[1] += nearest([p[1]], ys, near)
        guides = { xs: onLines([p[0]], T.xs), ys: onLines([p[1]], T.ys) }
      }
      Object.assign(d.it, d.end ? lineFrom(fix, p, d.it.h) : lineFrom(p, fix, d.it.h))
      if (!d.it.rot) delete d.it.rot
    }
    if (d.mode === 'pan') {
      const b = toBox(d.from), q = cropRect(b, d.from.crop, cropping.ratio), [lx, ly] = turn(dx, dy, -rad(d.from.rot))
      d.it.crop = cropFrom(b, { ...q, x: clamp(q.x + lx, b.w - q.w, 0), y: clamp(q.y + ly, b.h - q.h, 0) }, cropping.ratio)
    }
    if (d.mode === 'frame') Object.assign(d.it, cropFrame(d.from, d.hx, d.hy, dx, dy, cropping.ratio))
    redraw()
    live()
  })
  let staleStage = false   // något ändrades av den andra värden medan du drog
  const endDrag = e => {
    if (!drag || e.pointerId !== drag.id) return
    const d = drag
    drag = null; guides = null; marquee = null
    if (!d.moved) {
      // Ett klick utan att dra: på tom yta avmarkeras allt, på något låst markeras det så att det går att låsa upp
      if (d.mode === 'marquee' && !d.add) pick(d.hit >= 0 && !lockedBy(slide()?.items[d.hit]) ? members(d.hit) : [])
      if (d.mode === 'move' && d.only) pick(d.only)
    }
    if (staleStage) { staleStage = false; setTimeout(() => { drawStage(); drawTools() }) }
    if (d.moved && d.mode !== 'marquee') { drawThumb(cur); changed(); drawPhone() }
    drawSel(); drawTools()
  }
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', endDrag)

  // Rulla för att zooma i bilden man beskär
  let wheelT = null
  stage.addEventListener('wheel', e => {
    const it = item(); if (!cropping || !it?.crop || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    if (!wheelT) snap()
    clearTimeout(wheelT); wheelT = setTimeout(() => { wheelT = null; drawThumb(cur) }, 500)
    it.crop.z = Math.round(clamp(it.crop.z * Math.exp(-e.deltaY / 600), 1, 5) * 1000) / 1000
    const z = $('tools').querySelector('[data-f="z"]'); if (z) z.value = it.crop.z
    redraw(); changed()
  }, { passive: false })

  // Dubbelklick på en text eller form: skriv direkt på slajden. På en bild: beskär.
  stage.addEventListener('dblclick', e => {
    const el = e.target.closest('.si'), i = el ? +el.dataset.i : -1, it = slide()?.items[i]
    if (!it || it.lock || editing || cropping || e.ctrlKey || e.metaKey || e.shiftKey || lockedBy(it)) return
    pick([i]); drawSel(); drawTools()   // i en grupp väljs bara den man dubbelklickar på
    if (it.type === 'image') startCrop()
    else if (it.type === 'text' || (it.type === 'shape' && it.shape !== 'line')) writeIn(i)
  })
  // Frågetexten och rundans namn hänger ihop med panelen åt båda hållen.
  // Medan man skriver ligger allt i ed: rutan (tx), markeringen (a till b) och stegen för att ångra.
  let ed = null
  const edItem = () => deck.slides.find(x => x.id === ed.sid)?.items.find(x => x.id === ed.iid)
  function writeIn(i) {
    const it = slide().items[i], s = slide()
    if (!it || !elOf(i)?.querySelector('.tx')) return
    if (it.grid || it.pair) { toast('Bilderna och texterna ändrar ni i panelen till höger'); return }
    if (locked(s) && (it.bind === 'label' || it.bind === 'title')) { toast('Quizet har börjat, frågan är låst'); return }
    tl.halt(); editing = true; snap()
    if (tl.layerOf(it.id)) drawStage(); else drawSel()   // en animerad text skrivs på sin vanliga plats
    const el = elOf(i), tx = el.querySelector('.tx')
    ed = { sid: s.id, iid: it.id, el, tx, a: 0, b: 0, hist: [], redo: [], at: 0, text: it.text, sig: '' }
    el.classList.add('writing')
    tx.innerHTML = it.bind === 'label' && !s.q?.label ? '' : textBody(it, true)
    tx.contentEditable = 'plaintext-only'
    if (tx.contentEditable !== 'plaintext-only') tx.contentEditable = 'true'
    tx.focus()
    document.getSelection().selectAllChildren(tx)
    tx.addEventListener('beforeinput', e => {
      if (e.inputType.startsWith('history')) { e.preventDefault(); edUndo(e.inputType === 'historyRedo'); return }
      if (e.inputType.startsWith('format')) { e.preventDefault(); return }
      if (Date.now() - ed.at > 600) edSnap()
      ed.at = Date.now()
    })
    tx.addEventListener('input', () => {
      // Det man skriver direkt efter en emoji hamnar i emojins bit, men ska ha textens toning
      tx.querySelectorAll('.em').forEach(x => { if (x.textContent.replace(EMOJI, '')) x.classList.remove('em') })
      const t = $('ipanel').querySelector('[data-tx]'); if (t && ed) { t.value = readDOM(ed.tx).text; grow(t) }
    })
    tx.addEventListener('blur', e => {
      // Klickar man i verktygsraden fortsätter man skriva i samma ruta
      if (!ed || toolsDown || inTools(e.relatedTarget)) return
      endWrite()
    })
  }
  // Det som står i rutan just nu sparas i slajden. Slajden kan ha bytts ut av den andra värden medan du skrev: skriv i den som gäller nu.
  function edSync(d = readDOM(ed.tx)) {
    const s = deck.slides.find(x => x.id === ed.sid), it = edItem()
    ed.text = d.text
    if (!it) return null
    if (it.bind === 'label' && s.q) { s.q.label = d.text; if (!d.text) return it }
    else if (it.bind === 'title') { s.title = d.text; if (!d.text) return it }
    else if (it.text !== d.text) delete it.bind
    it.text = d.text; setRuns(it, d.runs)
    return it
  }
  function edDraw() {
    const it = edItem(), i = slide()?.items.indexOf(it); if (!it) return
    tmp.innerHTML = slideHTML(slide())
    const box = tmp.content.querySelector(`.si[data-i="${i}"] .tx`)?.parentElement
    if (box) {
      ed.tx.parentElement.setAttribute('style', box.getAttribute('style'))
      const st = box.querySelector('.tx').getAttribute('style'); if (st) ed.tx.setAttribute('style', st); else ed.tx.removeAttribute('style')
    }
    ed.tx.innerHTML = ed.text ? textBody(it, true) : ''
    edSelect()
  }
  // Markera texten igen. Står markören i verktygsraden (t.ex. i hexrutan) visas markeringen ändå, som en färgad yta.
  function edSelect(focus = false) {
    const r = rangeIn(ed.tx, ed.a, ed.b)
    if (focus) ed.tx.focus({ preventScroll: true })
    if (document.activeElement === ed.tx) { const g = document.getSelection(); g.removeAllRanges(); g.addRange(r); CSS.highlights?.delete('marktext') }
    else if (window.Highlight) CSS.highlights?.set('marktext', new Highlight(r))
  }
  document.addEventListener('selectionchange', () => {
    if (!ed || document.activeElement !== ed.tx) return
    const d = readDOM(ed.tx, document.getSelection()); if (d.a == null) return
    ed.a = d.a; ed.b = d.b; ed.text = d.text
    const f = formatAt({ ...edItem(), text: d.text, runs: d.runs }, d.a, d.b), sig = JSON.stringify([f, [...f.mixed]])
    if (sig !== ed.sig) { ed.sig = sig; if (!pop) drawTools() }
  })
  // Ångra medan man skriver
  const edState = () => ({ d: readDOM(ed.tx), a: ed.a, b: ed.b, base: baseOf(edItem() || {}) })
  function edSnap() { ed.hist.push(edState()); if (ed.hist.length > 100) ed.hist.shift(); ed.redo.length = 0 }
  function edUndo(redo) {
    const from = redo ? ed.redo : ed.hist, to = redo ? ed.hist : ed.redo; if (!from.length || !edItem()) return
    to.push(edState())
    const o = from.pop(); Object.assign(edItem(), o.base); edSync(o.d); ed.a = o.a; ed.b = o.b; ed.at = 0
    changed(); edDraw(); drawTools()
  }
  function endWrite(tools = true) {
    if (!ed) return
    // Ett värde som är halvvägs skrivet i verktygsraden ska gälla det markerade, inte hela rutan
    if (tools && inTools(document.activeElement)) document.activeElement.blur()
    const before = JSON.stringify(slide()?.q?.label) + slide()?.title
    edSync()
    ed = null; editing = false; CSS.highlights?.delete('marktext')
    changed(); drawStage(); drawThumb(cur)
    if (before !== JSON.stringify(slide()?.q?.label) + slide()?.title) drawPanel()   // annars hinner ett klick i panelen försvinna
    if (tools) drawTools()
  }
  let toolsDown = false
  document.addEventListener('pointerdown', e => {
    const text = e.target.matches?.('#ipanel [data-tx]')
    toolsDown = !!inTools(e.target) && !text
    if (ed && text) { endWrite(false); e.target.value = item() ? txOf(item()) : '' }   // skriv vidare i panelen i stället
    else if (ed && !toolsDown && !ed.tx.contains(e.target)) endWrite()
  }, true)
  document.addEventListener('pointerup', () => setTimeout(() => { toolsDown = false }), true)
  for (const root of tools) root.addEventListener('mousedown', e => { if (ed && !e.target.closest('input, select, label')) e.preventDefault() })   // knappar tar inte markören från texten

  // Vilken del av texten gäller formatet? Det markerade, ordet där markören står, eller hela rutan när man inte skriver.
  function fmtRange() {
    if (!ed || !ed.text) return [0, Infinity]
    return ed.a < ed.b ? [ed.a, ed.b] : wordAt(ed.text, ed.a)
  }
  function applyFmt(fn) {
    if (!ed) { for (const it of free()) format(it, 0, Infinity, fn); return true }
    const it = edSync(), r = fmtRange()
    if (!it) return false
    if (!r) { toast('Markera texten du vill ändra'); return false }
    format(it, ...r, fn); return true
  }
  function fmtEdit(fn) {
    if (!ed) return edit(() => applyFmt(fn), 'stage')
    edSnap()
    if (applyFmt(fn)) { changed(); edDraw(); drawThumb(cur) }
    drawTools(); edSelect(true)
  }
  const fmtNow = it => ed ? formatAt({ ...it, ...(d => ({ text: d.text, runs: d.runs }))(readDOM(ed.tx)) }, ...(ed.a < ed.b ? [ed.a, ed.b] : fmtRange() || [ed.a, ed.a])) : formatAt(it, 0, Infinity)

  // ---------- Tangentbordet ----------
  document.addEventListener('keydown', e => {
    const zk = (e.ctrlKey || e.metaKey) && !e.altKey && { '+': 1, '=': 1, '-': -1, 0: 0 }[e.key]
    if (typeof zk === 'number' && slide() && !document.querySelector('dialog[open]')) { e.preventDefault(); if (zk) stepZoom(zk); else setZoom(1); return }
    if (editing) {
      if (e.key === 'Escape') { endWrite(); return }
      if (!ed || document.activeElement !== ed.tx || !(e.ctrlKey || e.metaKey)) return
      const c = e.key.toLowerCase(), k = { b: 'bold', i: 'italic', u: 'underline' }[c]
      if (k) { e.preventDefault(); const f = fmtNow(edItem()), on = !f[k] || f.mixed.has(k); fmtEdit(() => ({ [k]: on })) }
      if (c === 'z' || c === 'y') { e.preventDefault(); edUndo(c === 'y' || e.shiftKey) }
      return
    }
    if ($('edlg').open || (library.isOpen || gifs.isOpen || facits.isOpen)) return
    if (e.key === 'Escape' && $('ctx')) { closeCtx(); return }
    if (e.key === 'Escape' && pop) { pop = null; drawTools(); return }
    if (e.target.closest('input, textarea, [contenteditable]')) return
    const mod = e.ctrlKey || e.metaKey
    // Inzoomat: håll mellanslag och dra för att flytta runt. Ett kort tryck når tidslinjen när man släpper (keyup).
    if (e.key === ' ' && !mod && zoom > 1) {
      const btn = !!e.target.closest('button, select, a, summary')
      if (!btn) e.preventDefault()
      hand ||= { at: Date.now(), btn, used: false }; fit.classList.add('hand'); return
    }
    if (!mod && !cropping && tl.key(e)) return
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); undo(true); return }
    const k = e.key.toLowerCase(), it = sels.length > 0
    if (cropping && (e.key === 'Escape' || e.key === 'Enter')) { e.preventDefault(); endCrop(); return }
    if (mod && k === 'a' && tl.active && !cropping) { e.preventDefault(); tl.selectAll(); return }
    if (mod && k === 'a' && slide()) { e.preventDefault(); endCrop(); pick(slide().items.flatMap((x, i) => x.lock || members(i).some(n => lockedBy(slide().items[n])) ? [] : [i])); drawSel(); drawTools(); return }
    if (mod && k === 'g' && it) { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); return }
    if (mod && k === 'd' && it) { e.preventDefault(); addCopies(picks()); return }
    if (it && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); removePicked(); return }
    if (it && e.key.startsWith('Arrow') && !free().length) { e.preventDefault(); return }
    if (it && e.key.startsWith('Arrow')) {
      e.preventDefault()
      const st = e.shiftKey ? 5 : 0.5
      const mx = { ArrowLeft: -st, ArrowRight: st }[e.key] || 0, my = { ArrowUp: -st, ArrowDown: st }[e.key] || 0
      if (tl.nudge(mx, my)) return
      edit(() => { for (const x of free()) { x.x = round(x.x + mx); x.y = round(x.y + my) } }, 'stage')
      return
    }
    if (!it && multi.size > 1 && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); removeSlides(marked()); return }
    if (!it && multi.size && e.key === 'Escape') { multi.clear(); drawThumbs(); return }
    if (!it && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && deck.slides.length) {
      e.preventDefault(); goTo(clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, deck.slides.length - 1))
    }
    if (e.key === 'Escape' && it) { sels = []; drawSel(); drawTools() }
  })

  // ---------- Tillsammans ----------
  // Andra värdar i samma quiz: deras slajd, markering och muspekare syns här
  let peers = []
  const peerLayer = document.createElement('div'); peerLayer.className = 'peerlayer'
  const cursors = new Map()
  const lockedBy = it => it && peers.find(p => p.slide === slide()?.id && peerSels(p).includes(it.id))
  const peerSels = p => p.sels || (p.sel ? [p.sel] : [])
  function announce() { const ids = picks().map(x => x.id).filter(Boolean); collab?.setState({ slide: slide()?.id || null, sel: ids[0] || null, sels: ids }) }
  function markPeers() {
    const st = $('stage'), s = slide()
    st.querySelectorAll('.peersel').forEach(el => { el.classList.remove('peersel'); el.style.removeProperty('--pc') })
    st.querySelectorAll('.peertag').forEach(el => el.remove())
    if (!s) return
    for (const p of peers) {
      if (p.slide !== s.id) continue
      peerSels(p).forEach((id, k) => {
        const el = st.querySelector(`.si[data-i="${s.items.findIndex(it => it.id === id)}"]`); if (!el) return
        el.classList.add('peersel'); el.style.setProperty('--pc', p.color)
        if (!k) el.insertAdjacentHTML('beforeend', `<span class="peertag" style="background:${esc(p.color)}">${esc(p.name)}</span>`)
      })
    }
  }
  function markThumbPeers() {
    const th = $('thumbs'); if (!th) return
    th.querySelectorAll('.tpeers').forEach(el => el.remove())
    for (const el of th.querySelectorAll('.th[data-id]')) {
      const here = peers.filter(p => p.slide === el.dataset.id); if (!here.length) continue
      el.insertAdjacentHTML('beforeend', `<span class="tpeers">${here.map(p => `<span style="background:${esc(p.color)}" title="${esc(p.name)} är här">${esc(p.name.charAt(0))}</span>`).join('')}</span>`)
    }
  }
  function drawWho() {
    const names = [...new Map(peers.map(p => [p.name + p.color, p])).values()]
    $('who').innerHTML = names.map(p => `<span class="wchip"><i style="background:${esc(p.color)}"></i>${esc(p.name)} är här</span>`).join('')
  }

  // Ändringar från den andra värden
  function applyRemote(ops, from) {
    const curId = slide()?.id, mine = picks()
    const wasCur = cur, wasTyped = focusedValue()
    // Slajdar där jag har egna ändringar som inte hunnit sparas. De ska jag själv spara, annars kan båda tro att den andra gör det.
    const unsaved = new Set(diffOps(shadow, deck).filter(o => o.op === 'slide').map(o => o.slide.id))
    const before = new Map(ops.filter(o => o.op === 'slide').map(o => [o.slide.id, structuredClone(deck.slides.find(x => x.id === o.slide.id))]))
    // Kopior, så att det du har markerat inte skrivs in i ops:en. Då skulle din ändring räknas som redan skickad och sparad.
    // Har ni ändrat samma slajd samtidigt läggs bara det den andra ändrade in. Är det exakt samma fält
    // gäller samma värds ändring hos er båda, så att ni aldrig ser olika saker.
    const mineIds = new Set(mine.map(m => m.id)), none = new Set(), win = !!from && from.from < collab.me.tab, touched = new Set()
    for (const o of structuredClone(ops)) {
      const my = o.op === 'slide' && o.prev && deck.slides.find(x => x.id === o.slide.id)
      if (my) { mergeSlide(my, o.prev, o.slide, my.id === curId ? mineIds : none, win); touched.add(my.id) } else applyOps(deck, [o]).forEach(id => touched.add(id))
    }
    deck.slides.forEach(x => { x.kind ||= 'slide'; x.items ||= [] })
    // Det du har markerat är låst för den andra, så din version behålls
    const now = deck.slides.find(x => x.id === curId)
    // (saknas den helt har den andra inte hunnit få den än, t.ex. något du precis klistrat in)
    if (now && touched.has(curId)) for (const m of mine) { const k = now.items.findIndex(it => it.id === m.id); if (k >= 0) now.items[k] = m; else now.items.push(m) }
    // Kopiorna för ångra och det som räknas som sparat följer med
    const slideOps = ops.filter(o => o.op === 'slide' || o.op === 'del')
    for (const h of [...history, ...future]) for (const o of slideOps) {
      const old = o.op === 'slide' && h.slides.find(x => x.id === o.slide.id), prev = old && (o.prev || before.get(o.slide.id))
      if (prev) mergeSlide(old, prev, o.slide, mineIds); else applyOps(h, structuredClone([o]))
    }
    if (ops.some(o => o.op === 'meta')) for (const h of [...history, ...future]) if (deck.gradeAfter) h.gradeAfter = deck.gradeAfter; else delete h.gradeAfter
    for (const sh of [shadow, bshadow]) {
      for (const o of ops) {
        if (sh === shadow && o.op === 'slide' && unsaved.has(o.slide.id)) continue
        if (sh === bshadow && o.prev && sh.slides.has(o.slide.id)) {   // det vi båda har: mitt senast skickade och den andras ändring
          const b = JSON.parse(sh.slides.get(o.slide.id)); mergeSlide(b, o.prev, o.slide, none, win); sh.slides.set(o.slide.id, JSON.stringify(b)); continue
        }
        if (o.op === 'slide') { sh.slides.set(o.slide.id, JSON.stringify(o.slide)); if (!sh.order.includes(o.slide.id)) sh.order.push(o.slide.id) }
        if (o.op === 'del') { sh.slides.delete(o.id); sh.order = sh.order.filter(id => id !== o.id) }
        if (o.op === 'meta') sh.meta = JSON.stringify(o.meta)
      }
      sh.order = deck.slides.map(x => x.id).filter(id => sh.slides.has(id))
    }
    quizFromDeck(deck); applyBinds(deck)
    // Skiljer sig din version fortfarande (du ändrade något samtidigt) skickas och sparas den
    if (diffOps(bshadow, deck).length) live()
    if (!dirty && !saving && diffOps(shadow, deck).length) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 700) }
    // Stå kvar på samma slajd och samma markering
    const ci = deck.slides.findIndex(x => x.id === curId)
    if (curId && ci < 0) { toast(`${from?.name || 'Den andra värden'} tog bort slajden du var på`); cur = clamp(wasCur, 0, Math.max(0, deck.slides.length - 1)); sels = [] }
    else if (ci >= 0) { cur = ci; pick(mine.map(m => deck.slides[ci].items.findIndex(it => it.id === m.id)).filter(i => i >= 0)) }
    drawThumbs()
    if (touched.has(curId) || ci !== wasCur || ci < 0) {
      if (!editing && !drag) { drawStage(); drawTools() } else staleStage = true
      const ae = document.activeElement
      if (ae?.closest?.('#panel')) refreshPanel(wasTyped); else drawPanel()
      if (ae !== $('notes')) drawNotes()
      else if (wasTyped !== (slide()?.notes || '')) { setKeepingCaret(ae, slide()?.notes || ''); sizeNotes() }
    } else drawStatus()
    facits.refresh()
  }

  // Hämta allt från databasen igen, t.ex. när nätet kommer tillbaka
  let resyncing = false
  async function resync() {
    if (resyncing || editing || drag) return
    resyncing = true
    try {
      await flush()
      const fresh = await call('get_presentation', { p_quiz: quiz.id })
      if (!Array.isArray(fresh?.slides) || dirty || saving || editing || drag) return
      const curId = slide()?.id, selIds = picks().map(x => x.id)
      deck = fresh; deck.slides.forEach(x => { x.kind ||= 'slide'; x.items ||= [] })
      shadow = snapshot(deck)
      deck.slides.forEach(x => x.items.forEach((it, k) => { it.id ||= `${x.id}-${k}` }))
      quizFromDeck(deck); applyBinds(deck); bshadow = snapshot(deck)
      history.length = 0; future.length = 0
      const ci = deck.slides.findIndex(x => x.id === curId)
      cur = ci >= 0 ? ci : clamp(cur, 0, Math.max(0, deck.slides.length - 1))
      pick(ci >= 0 ? selIds.map(id => deck.slides[cur].items.findIndex(it => it.id === id)).filter(i => i >= 0) : [])
      if (document.activeElement?.closest?.('#panel, #notes')) { drawThumbs(); drawStage(); drawTools(); drawStatus() } else drawAll()
      facits.refresh()
    } catch {} finally { resyncing = false }
  }

  // Muspekarna
  function showCursor(c) {
    let k = cursors.get(c.tab)
    if (!c.slide || c.slide !== slide()?.id) { if (k) k.el.hidden = true; return }
    if (!k) {
      const el = document.createElement('div'); el.className = 'pcursor'
      el.innerHTML = `<svg viewBox="0 0 16 20" width="18" height="22"><path d="M1 1l13 10-6 1 3 6-3 1-3-6-4 4z" fill="${esc(c.color)}" stroke="#fff" stroke-width="1.2"/></svg><span style="background:${esc(c.color)}">${esc(c.name)}</span>`
      k = { el }; cursors.set(c.tab, k)
    }
    if (!k.el.isConnected || k.el.parentNode !== peerLayer) peerLayer.append(k.el)
    k.el.hidden = false; k.el.style.left = `${clamp(c.x, 0, 100)}%`; k.el.style.top = `${clamp(c.y, 0, 100)}%`
    clearTimeout(k.t); k.t = setTimeout(() => { k.el.hidden = true }, 10000)
  }
  $('stage').addEventListener('pointermove', e => {
    const r = $('stage').querySelector('.stage')?.getBoundingClientRect(); if (!r || !slide()) return
    collab.sendCursor({ slide: slide().id, x: round((e.clientX - r.left) / r.width * 100), y: round((e.clientY - r.top) / r.height * 100) })
  })
  $('stage').addEventListener('pointerleave', () => collab.sendCursor({ slide: null }))

  const collab = createCollab({
    quizId: quiz.id, user,
    onOps: (ops, from) => applyRemote(ops, from),
    onPeers: p => {
      peers = p; markPeers(); markThumbPeers(); drawWho()
      for (const [tab, k] of cursors) if (!p.some(x => x.tab === tab)) { k.el.remove(); cursors.delete(tab) }
      // Markerade ni samma sak på exakt samma gång släpper du den, så ni inte drar i den samtidigt
      const mineNow = sels.filter(i => !lockedBy(slide()?.items[i]))
      if (mineNow.length !== sels.length) { drag = null; guides = null; marquee = null; pick(mineNow); drawStage(); drawTools() }
    },
    onCursor: showCursor,
    onReconnect: resync
  })
  window.addEventListener('online', resync)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resync() })

  drawAll()
  // Från Nästa quiz i Mina quiz kommer man direkt till listan över det som är kvar
  if (location.hash === '#redo') { window.history.replaceState(null, '', location.pathname + location.search); showReady() }
  if (diffOps(shadow, deck).length) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 1500) }   // nya id:n sparas
}
