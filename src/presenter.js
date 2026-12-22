// Presentationsredigeraren: här byggs hela quizet, både slajdarna och frågorna.
// Ungefär som Google Slides: slajdarna till vänster, den valda slajden i mitten och
// en panel till höger där du väljer om slajden är en vanlig slajd, en fråga eller en rundstart.
// Frågorna sparas automatiskt in i quizet, så rättning och ställning fungerar som förut.
import { esc, toast, call, nice } from './ui.js'
import { snapshot, diffOps, applyOps, mergeSlide } from './deckops.js'
import { createCollab } from './collab.js'
import { check, clean } from './editor.js'
import { toSave } from './quizformat.js'
import { cardHTML, optsHTML, ordHTML, sldHTML, pinHTML, pinBoardHTML, EMPTY_TEXT, EMPTY_MC, EMPTY_ORD, EMPTY_SLD, EMPTY_PIN, EMPTY_BRAIN, brainListHTML, leverHTML } from './qcards.js'
import { sldFmt } from './grade.js'
import { stripNo } from './numbers.js'
import { SHAPES, MASKS, SW, SH, shapeItem } from './shapes.js'
import { rad, toBox, turn, normDeg, bounds, snapTargets, nearest, onLines, resize, lineEnds, lineFrom, CROP0, cropRect, cropFrom, cropFrame, fitBox, squareBox } from './geom.js'
import { FMT, baseOf, setRuns, format, formatAt, wordAt, readDOM, rangeIn } from './richtext.js'
import { hexOf, darker, deckColors, colorPop, widthRow, shapeGrid } from './toolbar.js'
import { FONTS, TRANSITIONS, slideHTML, textBody, showSlideIn, blankSlide, blankQ, QTYPES, TF, segFix, deckToQuiz, SEG_MAX_ROWS, SEG_MAX_COLS, ORD_MAX, BRAIN_MAX, textItem, setKind, applyBinds, quizFromDeck, settle, slidesFromQuiz, uploadImage, uploadAudio, AUDIO_MAX_MB, uploadVideo, parseVideoLink, videoItem, VIDEO_MAX_MB, uid, DEFAULT_BG } from './slides.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const round = v => Math.round(v * 100) / 100
const kindOf = s => s?.kind || 'slide'
const KINDS = [['slide', 'Vanlig slajd'], ['question', 'Fråga'], ['round', 'Rundstart']]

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
  let cur = 0, sels = [], cropping = null, editing = false, askImport = null
  const history = [], future = []
  quizFromDeck(deck); applyBinds(deck)
  let bshadow = snapshot(deck)   // det som senast skickades direkt till de andra värdarna

  app.innerHTML = `
    <div class="hosthead"><div class="ptitle"><p class="kick">Presentation och frågor</p>
        <input id="qtitle" class="h1in" value="${esc(quiz.title)}" aria-label="Quizets namn" maxlength="80">
        <input id="qdate" type="date" value="${esc(quiz.quiz_date || '')}" aria-label="Datum"></div>
      <p class="mut"><span id="who" class="who"></span><span id="saved">Allt är sparat</span> · <a class="link" href="${back}">Till Mina quiz</a> · <a class="link" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}">Kör quizet</a></p></div>
    <div class="ptools" id="tools"></div>
    <div class="pz">
      <aside class="thumbs" id="thumbs"></aside>
      <div class="pmain"><div class="stagerow"><div class="ed-stage" id="stage"></div><div class="phone" id="phone" hidden></div></div>
        <p class="mut hint">Dubbelklicka på en text eller form för att skriva, och på en bild för att beskära. Markera några ord medan du skriver för att ändra bara dem. Ctrl-klicka eller dra en ruta för att markera flera. Högerklicka för fler val. Dra in eller klistra in bilder direkt. Ctrl+Z ångrar.</p>
        <label for="notes" class="noteslbl">🗒️ Anteckningar till värden <span class="mut">(syns bara i värdvyn under kvällen)</span></label>
        <textarea id="notes" rows="4" placeholder="Pratmanus, ledtrådar, roliga fakta…"></textarea></div>
      <aside class="qpanel" id="panel"></aside>
    </div>
    <input type="file" id="fimg" accept="image/*" hidden><input type="file" id="fbg" accept="image/*" hidden><input type="file" id="fvid" accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov" hidden><input type="file" id="faud" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac" multiple hidden>`
  const $ = id => document.getElementById(id)
  const slide = () => deck.slides[cur]

  // Namn och datum sparas när du lämnar rutan
  const saveMeta = async () => {
    const t = $('qtitle').value.trim(); if (!t) { $('qtitle').value = quiz.title; return }
    if (t === quiz.title && ($('qdate').value || null) === (quiz.quiz_date || null)) return
    try { await call('update_quiz', { p_quiz: quiz.id, p_title: t, p_date: $('qdate').value || null }); quiz.title = t; quiz.quiz_date = $('qdate').value || null; toast('Namnet är sparat') } catch {}
  }
  $('qtitle').addEventListener('change', saveMeta); $('qdate').addEventListener('change', saveMeta)
  $('qtitle').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur() })
  $('tools').addEventListener('keydown', e => { if (e.target.id === 'vlink' && e.key === 'Enter') app.querySelector('[data-a="vlink"]')?.click() })
  // sels är platserna på det som är markerat. item() är det enda markerade, picks() allt som är markerat.
  const item = () => sels.length === 1 ? slide()?.items[sels[0]] : undefined
  const picks = () => sels.map(i => slide()?.items[i]).filter(Boolean)
  const free = () => picks().filter(it => !it.lock)
  // Allt som hör till samma grupp som sak nummer i
  const members = i => { const its = slide().items, g = its[i]?.group; return g ? its.flatMap((it, k) => it.group === g ? [k] : []) : [i] }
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
    liveT = setTimeout(() => { liveT = null; const ops = diffOps(bshadow, deck); bshadow = snapshot(deck); collab.sendOps(ops) }, 120)
  }
  // Spara i databasen: bara slajdarna som ändrats
  async function save() {
    if (saving) { clearTimeout(saveT); saveT = setTimeout(save, 300); return }
    saving = true; dirty = false
    try {
      const snap0 = snapshot(deck), ops = diffOps(shadow, deck)
      if (ops.length) await call('patch_presentation', { p_quiz: quiz.id, p_ops: ops })
      shadow = snap0
      clearTimeout(quizT); quizT = setTimeout(syncQuiz, 2500)
      if (!dirty) $('saved').textContent = 'Allt är sparat ✓'
    } catch { dirty = true; $('saved').textContent = 'Kunde inte spara. Försöker igen…'; clearTimeout(saveT); saveT = setTimeout(save, 3000) }
    saving = false
    drawStatus()
  }
  // Frågorna sparas in i quizet när ingen har skrivit på en stund, så en halvskriven fråga inte hamnar där
  let quizT
  async function syncQuiz() {
    if (!deck.quizInSlides || started) return
    if (dirty || saving || typing()) { quizT = setTimeout(syncQuiz, 2000); return }
    const rounds = quizFromDeck(deck)
    if (check(rounds).length) return
    const json = JSON.stringify(toSave(clean(rounds)))
    if (json === synced) return
    try { await call('save_quiz', { p_quiz: quiz.id, p_rounds: JSON.parse(json) }); synced = json; drawStatus() } catch { quizT = setTimeout(syncQuiz, 5000) }
  }
  async function flush() {
    clearTimeout(saveT)
    if (dirty && !saving) await save()
    for (let k = 0; saving && k < 100; k++) await new Promise(r => setTimeout(r, 100))
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault() })

  // Ångra: spara en kopia av allt innan varje ändring
  // Ångra gäller bara dina egna ändringar: när den andra värden ändrar en slajd uppdateras även kopiorna här
  function snap() { history.push(structuredClone(deck)); if (history.length > 60) history.shift(); future.length = 0 }
  function undo(redo) {
    const from = redo ? future : history, to = redo ? history : future
    if (!from.length) return
    to.push(structuredClone(deck)); deck = from.pop()
    cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sels = []
    changed(); drawAll()
  }
  // Gör en ändring: kopia för ångra, ändra, spara och rita om
  function edit(fn, what = 'all') {
    snap(); fn(); changed()
    if (what === 'stage') { drawStage(); drawThumb(cur); drawTools() } else drawAll()
  }

  // ---------- Rita ----------
  const badge = s => (kindOf(s) === 'question' ? `<span class="tbadge q">${s.ref ? `${s.ref.g ? `R${s.ref.g} · ` : ''}F${s.ref.n}` : 'Fråga'}</span>`
    : kindOf(s) === 'round' ? `<span class="tbadge r">Runda ${s.ref?.g || ''}</span>` : '')
    + (s.audio?.length ? `<span class="tbadge a" title="${s.audio.length} ljudfil${s.audio.length > 1 ? 'er' : ''}">🔊${s.audio.length > 1 ? s.audio.length : ''}</span>` : '')
    + (kindOf(s) === 'question' && s.timer ? `<span class="tbadge a" title="Timer ${s.timer} sekunder">⏱️</span>` : '')
  const locked = s => started && kindOf(s) !== 'slide'

  let armT   // "Säker?" går tillbaka efter 3 sekunder. En gammal nedräkning får inte störa nästa slajd.
  function drawThumbs() {
    clearTimeout(armT)
    $('thumbs').innerHTML = deck.slides.map((s, i) => `
      <div class="th${i === cur ? ' on' : ''}" data-a="go" data-n="${i}" data-id="${esc(s.id)}" id="th-${i}" draggable="true"><span class="thn">${i + 1}</span>${badge(s)}${slideHTML(s)}</div>
      ${i === cur ? `<div class="thtools">
        <button class="ico" data-a="up" ${i && !locked(s) && !locked(deck.slides[i - 1]) ? '' : 'disabled'} aria-label="Flytta slajden upp">↑</button>
        <button class="ico" data-a="down" ${i < deck.slides.length - 1 && !locked(s) && !locked(deck.slides[i + 1]) ? '' : 'disabled'} aria-label="Flytta slajden ner">↓</button>
        <button class="ico" data-a="dup" ${locked(s) ? 'disabled' : ''} aria-label="Kopiera slajden">⧉</button>
        <button class="ico" data-a="del" ${locked(s) ? 'disabled' : ''} aria-label="Ta bort slajden">✕</button></div>` : ''}`).join('') + `
      <div class="addk">${started ? '<button class="sec" data-a="add" data-v="slide">+ Slajd</button><p class="mut addlock">🔒 Fråga och rundstart är låsta medan quizet är igång. Se panelen till höger.</p>'
        : '<button class="sec" data-a="add" data-v="slide">+ Slajd</button><button class="sec" data-a="add" data-v="question">+ Fråga</button><button class="sec" data-a="add" data-v="round">+ Rundstart</button>'}</div>`
    markThumbPeers()
  }
  function drawThumb(i) { const t = $(`th-${i}`); if (t) { t.innerHTML = `<span class="thn">${i + 1}</span>${badge(deck.slides[i])}${slideHTML(deck.slides[i])}`; markThumbPeers() } }

  function drawStage() {
    const s = slide()
    if (!s) {
      $('stage').innerHTML = `<div class="pempty"><h2>Här bygger du quizet</h2>
        <p>Lägg till slajdar till vänster. Frågorna numreras av sig själva. Hör några frågor ihop, till exempel en kakafoni, kan du lägga en rundstart före dem. ${oldCount && !deck.quizInSlides ? `Du kan också hämta in de ${oldCount} frågor som redan finns i quizet.` : ''}</p>
        <div class="row">${oldCount && !deck.quizInSlides ? `<button class="pri small" data-a="import">Hämta in quizets ${oldCount} frågor</button>` : `<button class="pri small" data-a="add" data-v="question">+ Fråga</button>`}
          <button class="sec" data-a="add" data-v="slide">+ Vanlig slajd</button></div></div>`
      drawPhone(); return
    }
    $('stage').innerHTML = slideHTML(s)
    $('stage').append(selLayer, peerLayer)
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
    markLocks(); drawSel()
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
    let h = ''
    if (editing) h = ''
    else if (cropping && one?.crop) {
      const b = toBox(one), q = cropRect(b, one.crop, cropping.ratio)
      h = `<div class="gclip"><div class="sbox crop" style="${boxCSS(one)}"><img class="ghost" src="${esc(one.src)}" draggable="false" alt="" style="left:${q.x / b.w * 100}%;top:${q.y / b.h * 100}%;width:${q.w / b.w * 100}%;height:${q.h / b.h * 100}%"></div></div><div class="sbox crop" style="${boxCSS(one)}"><span class="cframe"></span>${handles(one)}</div>`
    } else {
      h = its.map(it => `<div class="sbox${it.lock ? ' lk' : ''}${it.shape === 'line' ? ' ln' : ''}" style="${boxCSS(it)}">${it !== one || it.lock ? '' : it.shape === 'line'
        ? '<span class="hdl" data-h="l0" style="left:0;top:50%;cursor:move"></span><span class="hdl" data-h="l1" style="left:100%;top:50%;cursor:move"></span>'
        : handles(it) + rotHandle(it)}${it.lock ? '<span class="lktag">🔒</span>' : ''}</div>`).join('')
      if (its.length > 1) { const b = bounds(its); h += `<div class="sall" style="left:${b.x / SW * 100}%;top:${b.y / SH * 100}%;width:${b.w / SW * 100}%;height:${b.h / SH * 100}%"></div>` }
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
    $('stage').closest('.stagerow').classList.toggle('mob', mobile)
    if (!mobile) return
    let card = ''
    if (s && kindOf(s) === 'question' && s.q) {
      const d = s.q, q = { ...deckToQuiz(structuredClone(d)), id: 'pv' }
      q.options = q.options.filter(o => o.trim())
      card = cardHTML(q, `Fråga ${s.ref?.n || ''} · ${d.label || 'Frågan'}`).replace('class="card"', 'class="card now"')
    }
    el.innerHTML = `<div class="phtop">Quiz<span>ahoy</span></div><div class="phbody">
        <p class="kick">Ditt lag</p><div class="mslide"></div>${card ||
        `<p class="mut phnote">${s ? (kindOf(s) === 'round' ? 'Rundstarten visas bara som bild. Frågorna dyker upp under bilden när ni öppnar rundan i Kör quiz.' : 'En vanlig slajd visas bara som bild i telefonen.') : ''}</p>`}
        ${card && s.ref?.g ? '<p class="mut phnote">I telefonen ligger rundans alla frågor under varandra. Frågan som visas på storbilden får en gul ram.</p>' : ''}</div>`
    if (s) showSlideIn(el.querySelector('.mslide'), s, { animate: false, simple: true })
    if (card) {
      const q = s.q
      if (q.kind === 'live') { /* kortet är klart: inget att svara på förrän frågan skickas */ }
      else if (q.kind === 'pin') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = q.img ? pinHTML(z, [], { me: 'pv', nameOf: () => '', colorOf: () => '' }) : ''; $('s-pv').textContent = EMPTY_PIN; $('b-pv').innerHTML = '<button class="pri">➕ Lägg ett förslag</button>' }
      else if (q.kind === 'sld') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = sldHTML(z, [], { me: 'pv', nameOf: () => '', colorOf: () => '' }); $('s-pv').textContent = EMPTY_SLD; $('b-pv').innerHTML = '<button class="pri">➕ Lägg ett förslag</button>' }
      else if (q.kind === 'ord') { const z = deckToQuiz(structuredClone(q)); $('o-pv').innerHTML = ordHTML({ id: 'pv' }, z.options, false); $('s-pv').textContent = EMPTY_ORD }
      else if (q.kind === 'buzz') { $('lv-pv').innerHTML = leverHTML({ qid: 'pv', state: 'ready', big: 'DRA!', msg: '⚡ <b>Spaken är fri!</b> Så här ser kaptenen den. Resten av laget ser den grå.' }); if (q.mode === 'write') $('s-pv').textContent = EMPTY_TEXT }
      else if (q.kind === 'brain') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = brainListHTML(z, [], [], { me: 'pv', nameOf: () => '' }); $('s-pv').textContent = EMPTY_BRAIN; $('b-pv').innerHTML = '<button class="sec">✋ Jag är klar</button>' }
      else if (q.kind === 'text' || q.kind === 'seg') $('s-pv').textContent = EMPTY_TEXT
      else { $('o-pv').innerHTML = optsHTML({ kind: 'mc', options: q.kind === 'tf' ? [...TF] : q.options.filter(o => o.trim()), id: 'pv' }, [], null, () => ''); $('s-pv').textContent = EMPTY_MC }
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
    b.parentElement.querySelectorAll('.opt').forEach(o => o.classList.toggle('sel', o === b))
  })

  // Små ikoner för justeringen. Klick på ikonen fäller ut de andra valen.
  const ICON = {
    left: '<path d="M3 5h18M3 10h12M3 15h18M3 20h12"/>', center: '<path d="M3 5h18M6 10h12M3 15h18M6 20h12"/>', right: '<path d="M3 5h18M9 10h12M3 15h18M9 20h12"/>',
    top: '<path d="M4 3h16M8 7h8v6H8z"/>', middle: '<path d="M4 12h4M16 12h4M8 8h8v8H8z"/>', bottom: '<path d="M4 21h16M8 11h8v6H8z"/>'
  }
  const svg = k => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${ICON[k]}</svg>`
  let pop = null   // vilken justeringsmeny som är utfälld
  const popBtn = (key, name, opts, curV) => `<span class="popwrap">
      <button class="ico" data-a="pop" data-v="${key}" aria-label="${name}" title="${name}" aria-expanded="${pop === key}">${svg(curV)}<span class="caret">▾</span></button>
      ${pop === key ? `<span class="popmenu">${opts.map(([v, l]) => `<button class="ico${curV === v ? ' armed' : ''}" data-a="${key}" data-v="${v}" title="${l}" aria-label="${l}">${svg(v)}</button>`).join('')}</span>` : ''}</span>`

  // Verktygen för texten, i en textruta eller en form
  const textTools = (it, colors, f = fmtNow(it)) => `
          <select data-f="font" class="fontsel" aria-label="Typsnitt">${f.mixed.has('font') ? '<option value="" selected disabled>Flera</option>' : ''}${FONTS.map(n => `<option value="${n}" ${!f.mixed.has('font') && f.font === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
          <span class="tgroup"><button class="ico" data-a="smaller" aria-label="Mindre text">A−</button><input type="number" class="szin" data-f="size" min="1" max="20" step="0.5" value="${f.mixed.has('size') ? '' : round(f.size)}" placeholder="–" aria-label="Textens storlek" title="Textens storlek"><button class="ico" data-a="bigger" aria-label="Större text">A+</button></span>
          <span class="tgroup">${[['bold', '<b>F</b>', 'Fetstil'], ['italic', '<i>K</i>', 'Kursiv'], ['underline', '<u>U</u>', 'Understruken'], ['strike', '<s>S</s>', 'Överstruken']]
            .map(([k, l, n]) => `<button class="ico${f[k] && !f.mixed.has(k) ? ' armed' : ''}" data-a="tog" data-v="${k}" aria-label="${n}" title="${n}">${l}</button>`).join('')}</span>
          ${colorPop({ key: 'color', label: 'Text', value: f.color, open: pop === 'c-color', colors })}
          ${popBtn('align', 'Vågrät justering', [['left', 'Vänster'], ['center', 'Centrera'], ['right', 'Höger']], it.align || 'center')}
          ${popBtn('valign', 'Lodrät justering', [['top', 'Överst'], ['middle', 'Mitten'], ['bottom', 'Nederst']], it.valign || 'middle')}
          <label class="pcol">Radavstånd <select data-f="lh">${[1, 1.15, 1.4, 1.7, 2].map(v => `<option value="${v}" ${Number(it.lh || 1.15) === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <button class="ico${it.list ? ' armed' : ''}" data-a="tog" data-v="list" title="Punktlista">• Lista</button>`
  const fillPop = (it, colors) => colorPop({ key: 'fill', label: 'Fyllning', value: it.fill, fallback: '#000000', open: pop === 'c-fill', none: true, grad: it.fill ? { key: 'fill2', value: it.fill2, dirKey: 'ga', dir: it.ga } : null, colors })
  const borderPop = (it, colors) => colorPop({ key: 'border', label: it.shape === 'line' ? 'Färg' : 'Kant', value: it.borderW ? it.border : '', open: pop === 'c-border', none: it.shape !== 'line', extra: widthRow(it.borderW, it.shape === 'line'), colors })
  const maskPop = it => `<span class="popwrap"><button class="ico" data-a="pop" data-v="mask" aria-expanded="${pop === 'mask'}">Form<span class="caret">▾</span></button>${pop === 'mask' ? shapeGrid('mask', MASKS, it.mask || 'rect') : ''}</span>`
  function itemTools(it, colors) {
    if (it.type === 'text') return textTools(it, colors) + fillPop(it, colors) + borderPop(it, colors)
    if (it.type === 'shape') return it.shape === 'line'
      ? `${borderPop(it, colors)}<button class="ico${it.tip ? ' armed' : ''}" data-a="tog" data-v="tip">Pilspets</button>`
      : `<span class="popwrap"><button class="ico" data-a="pop" data-v="setshape" aria-expanded="${pop === 'setshape'}">Byt form<span class="caret">▾</span></button>${pop === 'setshape' ? shapeGrid('setshape', MASKS, it.shape) : ''}</span>
        ${fillPop(it, colors)}${borderPop(it, colors)}${it.text ? textTools(it, colors) : '<button class="ico" data-a="write">Skriv text</button>'}`
    if (it.type === 'image') return `<button class="ico" data-a="crop">Beskär</button>${maskPop(it)}${borderPop(it, colors)}
        ${it.crop || it.mask ? '<button class="ico" data-a="uncrop">Visa hela bilden</button>' : `<div class="seg"><button class="${it.fit !== 'cover' ? 'on' : ''}" data-a="fit" data-v="contain">Hela bilden</button><button class="${it.fit === 'cover' ? 'on' : ''}" data-a="fit" data-v="cover">Fyll rutan</button></div>`}`
    return `<div class="seg"><button class="${it.fit !== 'cover' ? 'on' : ''}" data-a="fit" data-v="contain">Hela videon</button><button class="${it.fit === 'cover' ? 'on' : ''}" data-a="fit" data-v="cover">Fyll rutan</button></div>
          <button class="ico${it.autoplay ? ' armed' : ''}" data-a="tog" data-v="autoplay" title="Videon startar själv när slajden visas på storbilden">▶ Starta av sig själv</button>
          <span class="mut">${it.embed ? { youtube: 'YouTube', vimeo: 'Vimeo' }[it.embed.p] : 'Egen fil'} · styrs från Kör quiz</span>`
  }
  // Rotation, genomskinlighet och skugga
  function fxPop(it) {
    const a = it || picks()[0], op = a.op ?? 100
    return `<span class="popwrap"><button class="ico" data-a="pop" data-v="fx" aria-expanded="${pop === 'fx'}">Effekter<span class="caret">▾</span></button>${pop === 'fx' ? `<span class="popmenu fxpop">
        ${it ? `<label>Rotation <input type="range" min="-180" max="180" step="1" data-f="rot" value="${Math.round(a.rot || 0)}"><input type="number" min="-180" max="180" data-f="rot" value="${Math.round(a.rot || 0)}" aria-label="Rotation i grader"><span>°</span></label>` : ''}
        <label>Synlighet <input type="range" min="5" max="100" step="5" data-f="op" value="${op}"><input type="number" min="5" max="100" data-f="op" value="${op}" aria-label="Synlighet i procent"><span>%</span></label>
        <label class="chk"><input type="checkbox" data-fx="shadow" ${a.shadow ? 'checked' : ''}> Skugga</label></span>` : ''}</span>`
  }
  const cropTools = it => `<div class="pgroup sel croptools"><span class="mut">Dra i bilden för att flytta den, och i kanterna för att beskära.</span>
        <label class="pcol">Zooma <input type="range" min="1" max="5" step="0.01" data-f="z" value="${it.crop.z}"></label>${maskPop(it)}
        <button class="pri small" data-a="cropdone">✓ Klar</button></div>`

  function drawTools() {
    const s = slide(), it = item(), its = picks(), colors = pop?.startsWith('c-') ? deckColors(deck, cur, recent) : []
    const t = !s ? '' : `<div class="prow">
      <div class="pgroup"><button class="sec" data-a="text">+ Text</button><button class="sec" data-a="img">+ Bild</button>
        <span class="popwrap"><button class="sec" data-a="pop" data-v="shape" aria-expanded="${pop === 'shape'}">+ Form</button>${pop === 'shape' ? shapeGrid('shape', Object.keys(SHAPES)) : ''}</span><button class="sec" data-a="aadd">+ Ljud</button>
        <span class="popwrap"><button class="sec" data-a="pop" data-v="video" aria-expanded="${pop === 'video'}">+ Video</button>
          ${pop === 'video' ? `<span class="popmenu vpop">
            <button class="sec" data-a="vfile">📁 Välj en videofil från datorn</button>
            <span class="mut">Högst ${VIDEO_MAX_MB} MB. MP4 fungerar bäst. Korta klipp i 720p tar 5–15 MB.</span>
            <span class="vlinkrow"><input id="vlink" placeholder="…eller klistra in en YouTube- eller Vimeo-länk" aria-label="Länk till YouTube eller Vimeo"><button class="pri" data-a="vlink">Lägg till</button></span>
            <span class="mut">YouTube kan visa reklam. Egna filer gör aldrig det.</span>
            <span class="mut" id="usage">${usage == null ? '' : usageText()}</span></span>` : ''}</span></div>
      <div class="pgroup">${colorPop({ key: 'bg', label: 'Bakgrund', value: s.bg || DEFAULT_BG, open: pop === 'c-bg', grad: { key: 'bg2', value: s.bg2, dirKey: 'bgA', dir: s.bgA }, colors })}
        <button class="sec" data-a="bgimg">${s.bgImage ? 'Byt bakgrundsbild' : 'Bakgrundsbild'}</button>
        ${s.bgImage ? '<button class="ico" data-a="bgoff" aria-label="Ta bort bakgrundsbilden">✕</button>' : ''}</div>
      <div class="pgroup"><button class="${mobile ? 'veto' : 'sec'}" data-a="mob" aria-pressed="${mobile}" title="Se hur slajden och frågan blir i lagens telefoner">📱 Mobilvy</button></div></div>
      <div class="prow">${cropping && it ? cropTools(it) : its.length ? `<div class="pgroup sel">
        ${its.every(x => x.lock) ? `<span class="mut">🔒 ${its.length > 1 ? `${its.length} saker är låsta` : 'Låst'}, så att det inte följer med när du drar i annat.</span><button class="ico" data-a="lock">🔓 Lås upp</button>`
        : `${it ? itemTools(it, colors) : `<span class="mut">${its.length} markerade</span>
            ${its.every(x => x.group && x.group === its[0].group) ? '<button class="ico" data-a="ungroup" title="Ctrl+Skift+G">Dela upp gruppen</button>' : '<button class="ico" data-a="group" title="Ctrl+G">Gruppera</button>'}`}
          ${fxPop(it)}
          <button class="ico" data-a="front" aria-label="Lägg längst fram">Fram</button><button class="ico" data-a="back" aria-label="Lägg längst bak">Bak</button>
          <button class="ico" data-a="center" aria-label="Centrera">Centrera</button>
          <button class="ico" data-a="lock" title="Lås, så att det inte följer med när du drar i annat">🔒 Lås</button>
          <button class="ico" data-a="rm" aria-label="Ta bort">✕ Ta bort</button>`}</div>` : '<span class="mut">Klicka på en text, bild eller form för att ändra den.</span>'}</div>`
    $('tools').innerHTML = t
    // Håll den utfällda rutan innanför fönstret
    const m = $('tools').querySelector('.popmenu'), over = m ? m.getBoundingClientRect().right - document.documentElement.clientWidth + 10 : 0
    if (over > 0) m.style.left = `${-over}px`
  }

  // Panelen till höger: vad slajden är, och frågan med facit
  function drawPanel() {
    const s = slide()
    if (!s) { $('panel').innerHTML = '<div id="qstatus"></div>'; drawStatus(); return }
    const k = kindOf(s), dis = locked(s) ? 'disabled' : ''
    let body = ''
    if (askImport) body = `<div class="pask"><p><b>Quizet har redan ${oldCount} frågor</b> från frågeredigeraren. Från och med nu är det frågorna i presentationen som gäller.</p>
        <button class="pri" data-a="import">Hämta in dem som slajdar först</button>
        <button class="sec" data-a="replace">Börja om här, de gamla ersätts</button>
        <button class="link" data-a="noask">Avbryt</button></div>`
    else if (k === 'slide') body = '<p class="mut">En vanlig slajd visas bara, det finns inget att svara på. Gör den till en fråga ovanför, eller till en rundstart om några frågor ska höra ihop.</p>'
    else if (k === 'round') body = `
      <label for="pt">Rundans namn</label><input id="pt" data-f="title" value="${esc(s.title || '')}" placeholder="Kakafonin" ${dis}>
      <p class="mut">En rundstart är valfri. Den samlar frågorna efter den, så att lagen har alla framme samtidigt. ${(() => { const f = deck.slides.filter(x => kindOf(x) === 'question' && x.ref?.r === s.ref?.r).map(x => x.ref.n), n = f.length; return n ? `Rundan har ${n} ${n === 1 ? 'fråga' : 'frågor'}: Fråga ${f[0]}${n > 1 ? `–${f[n - 1]}` : ''}.` : 'Rundan har inga frågor än.' })()}</p>
      <p class="mut">Ska rundan sluta tidigare? Välj den första frågan som inte ska vara med och bocka ur ”Hör till rundan”.</p>`
    else {
      const q = s.q
      body = `
        ${groupBox(s, dis)}
        <label>Typ av fråga</label>
        <div class="qtypes">${QTYPES.map(([v, ic, l, d]) => `<button class="${q.kind === v ? 'on' : ''}" data-a="qkind" data-v="${v}" title="${d}" aria-pressed="${q.kind === v}" ${dis}><span class="qic">${ic}</span>${l}</button>`).join('')}</div>
        <label for="pl">${q.kind === 'live' ? 'Rubrik' : 'Frågan'} <span class="mut">(syns också i mobilen)</span></label>
        <textarea id="pl" data-f="label" rows="${q.kind === 'live' ? 1 : 2}" placeholder="${q.kind === 'live' ? 'Karaoke' : 'Vem sjöng Euphoria?'}" ${dis}>${esc(q.label)}</textarea>
        ${q.kind === 'text' ? `
          <label>Rätt svar${q.fields.length > 1 ? ' per fält' : ''}</label>
          ${q.fields.map((f, i) => `<div class="frow">
            ${q.fields.length > 1 ? `<input data-f="field" data-k="${i}" value="${esc(f)}" placeholder="Fält, t.ex. Låt" aria-label="Fältets namn" ${dis}>` : ''}
            <input class="facit" data-f="facit" data-k="${i}" value="${esc(q.facit[i] || '')}" placeholder="Rätt svar" aria-label="Rätt svar" ${dis}>
            ${q.fields.length > 1 && !dis ? `<button class="ico" data-a="fdel" data-k="${i}" aria-label="Ta bort fältet">✕</button>` : ''}</div>`).join('')}
          ${q.fields.length < 4 && !dis ? `<button class="link" data-a="fadd">+ Ett svarsfält till${q.fields.length === 1 ? ' (t.ex. låt och artist)' : ''}</button>` : ''}`
        : q.kind === 'pin' ? `
          <label>Bilden <span class="mut">(t.ex. en karta eller ett skivomslag)</span></label>
          ${q.img ? `<div class="pinedit${dis ? '' : ' on'}">${pinBoardHTML({ pin: { img: q.img, ar: q.ar } }, q.x == null ? [] : [q.x, q.y, ...deckToQuiz(structuredClone(q)).facit.slice(2)], [])}</div>
            <p class="mut">${q.x == null ? '<b>Klicka på bilden där rätt svar är.</b>' : 'Klicka på bilden för att flytta rätt punkt.'}</p>` : ''}
          ${dis ? '' : `<button class="sec small" data-a="pinimg">${q.img ? 'Byt bild' : '⬆️ Ladda upp en bild'}</button><input type="file" id="fpin" accept="image/*" hidden>`}
          <div class="sldset">
            <label><span class="sdot g"></span>Hel poäng inom <input data-f="pn" data-p="green" value="${esc(q.green)}" inputmode="decimal" ${dis}> %</label>
            <label><span class="sdot y"></span>Halv poäng inom <input data-f="pn" data-p="yellow" value="${esc(q.yellow)}" inputmode="decimal" ${dis}> %</label></div>
          <p class="mut">Ringarnas radie räknas i procent av bildens bredd. Lagen ser bara bilden, aldrig ringarna.</p>`
        : q.kind === 'sld' ? `
          <div class="sldset">
            <label>Från <input data-f="sl" data-p="min" value="${esc(q.min)}" inputmode="decimal" ${dis}></label>
            <label>Till <input data-f="sl" data-p="max" value="${esc(q.max)}" inputmode="decimal" ${dis}></label>
            <label>Steg <input data-f="sl" data-p="step" value="${esc(q.step)}" inputmode="decimal" ${dis}></label>
            <label>Enhet <input data-f="sl" data-p="unit" value="${esc(q.unit)}" placeholder="t.ex. km" maxlength="12" ${dis}></label></div>
          <label>Rätt svar</label>
          <input class="facit" data-f="sl" data-p="answer" value="${esc(q.answer)}" inputmode="decimal" placeholder="T.ex. 1984" ${dis}>
          <div class="sldset">
            <label><span class="sdot g"></span>Hel poäng inom ± <input data-f="sl" data-p="green" value="${esc(q.green)}" inputmode="decimal" ${dis}></label>
            <label><span class="sdot y"></span>Halv poäng inom ± <input data-f="sl" data-p="yellow" value="${esc(q.yellow)}" inputmode="decimal" ${dis}></label></div>
          <div id="sldhint"></div>`
        : q.kind === 'live' ? `
          <div class="sldset"><label>🎤 Bonus till laget som går upp <input data-f="bset" data-p="bonus" value="${esc(q.bonus)}" inputmode="decimal" ${dis}> p</label></div>
          <p class="mut">Frågan skriver ni under kvällen. I Kör quiz väljer ni vilka lag som är uppe, ger bonusen med ett tryck och skriver frågan medan de håller på. Den går att göra som skriv svar eller flerval, och lagen ser den först när ni trycker Skicka frågan.</p>
          <p class="mut">Blir det ingen fråga går det bra att bara dela ut poäng. Skriv 0 om det inte ska vara någon bonus.</p>`
        : q.kind === 'buzz' ? `
          <label>Hur svarar laget?</label>
          <div class="tfpick bzpick">${[['shout', '🗣️ Ropa ut', 'Kaptenen drar, laget ropar svaret. Ni trycker Rätt eller Fel i Kör quiz.'], ['write', '✍️ Skriv först', 'Laget skriver och låser svaret, sedan drar kaptenen. Appen rättar i dragordning.']].map(([v, l, d]) =>
            `<button class="${q.mode === v ? 'on' : ''}" data-a="bzmode" data-v="${v}" aria-pressed="${q.mode === v}" title="${d}" ${dis}>${l}</button>`).join('')}</div>
          <p class="mut">${q.mode === 'write' ? 'Alla i laget skriver i samma fält och godkänner (kaptenen kan lägga veto). Spaken är grå tills svaret är låst. Är första lagets svar fel går turen automatiskt vidare till nästa.' : 'Laget ropar ut svaret högt. Trycker ni ❌ Fel går turen vidare till nästa lag i kön, och storbilden visar vem som står på tur.'}</p>
          <label>Rätt svar ${q.mode === 'write' ? '' : '<span class="mut">(bara för er, lagen ser det inte)</span>'}</label>
          <input class="facit" data-f="bzans" value="${esc(q.answer || '')}" placeholder="${q.mode === 'write' ? 'Rätt svar' : 'Valfritt, en lapp till er'}" aria-label="Rätt svar" ${dis}>
          <div class="sldset"><label>⚡ Poäng för rätt svar <input data-f="bset" data-p="pts" value="${esc(q.pts)}" inputmode="decimal" ${dis}> p</label></div>
          <p class="mut">Spaken är låst tills ni släpper den i Kör quiz. Bara kaptenen kan dra, och servern tar tiden. Fel svar ger alltid 0. I rättningen kan ni skriva egna poäng per lag.</p>`
        : q.kind === 'brain' ? (() => { const n = q.items.filter(x => x.trim()).length, bon = Number(String(q.bonus ?? '').replace(',', '.')) || 0, mx = String(q.max ?? '').trim()
          return `
          <label>Alla rätta svar <span class="mut">(t.ex. alla artister som hörs)</span></label>
          ${q.items.map((o, i) => `<div class="frow"><span class="mut ordnr">${i + 1}</span>
            <input data-f="oitem" data-k="${i}" value="${esc(o)}" placeholder="Rätt svar" aria-label="Rätt svar ${i + 1}" ${dis}>
            ${!dis && q.items.length > 1 ? `<button class="ico" data-a="idel" data-k="${i}" aria-label="Ta bort">✕</button>` : ''}</div>`).join('')}
          ${q.items.length < BRAIN_MAX && !dis ? '<button class="link" data-a="iadd">+ Ett rätt svar till</button>' : ''}
          <div class="sldset">
            <label>🎉 Jackpot-bonus vid alla rätt <input data-f="bset" data-p="bonus" value="${esc(q.bonus)}" inputmode="decimal" ${dis}> p</label>
            <label>🚧 Max antal förslag per lag <input data-f="bset" data-p="max" value="${esc(q.max)}" inputmode="numeric" placeholder="Obegränsat" ${dis}></label></div>
          <p class="mut">Laget kastar in ett förslag i taget i en gemensam lista. 1 p per träff, fel gissningar ger 0, aldrig minus.
            Totalt ${n} p${bon ? ` + ${String(bon).replace('.', ',')} p i bonus om laget har alla rätt` : ''}. ${mx ? `Högst ${esc(mx)} förslag per lag (gäller hela laget tillsammans).` : 'Inget tak, laget får gissa hur mycket som helst.'}</p>` })()
        : q.kind === 'ord' ? `
          <label>Sakerna i rätt ordning <span class="mut">(lagen får dem blandade)</span></label>
          ${q.items.map((o, i) => `<div class="frow"><span class="mut ordnr">${i + 1}</span>
            <input data-f="oitem" data-k="${i}" value="${esc(o)}" placeholder="${['Först', 'Sedan', 'Sedan'][i] || 'Sedan'}" aria-label="Plats ${i + 1}" ${dis}>
            ${!dis ? `<button class="ico" data-a="iup" data-k="${i}" aria-label="Flytta upp" ${i ? '' : 'disabled'}>↑</button><button class="ico" data-a="idown" data-k="${i}" aria-label="Flytta ner" ${i < q.items.length - 1 ? '' : 'disabled'}>↓</button>${q.items.length > 2 ? `<button class="ico" data-a="idel" data-k="${i}" aria-label="Ta bort">✕</button>` : ''}` : ''}</div>`).join('')}
          ${q.items.length < ORD_MAX && !dis ? '<button class="link" data-a="iadd">+ En sak till</button>' : ''}
          <div class="segopts"><label class="chk"><input type="checkbox" data-f="oall" ${q.all ? 'checked' : ''} ${dis}> Hela ordningen måste vara rätt</label></div>
          <p class="mut">${q.all ? `Bara helt rätt ordning ger poäng (${q.items.filter(x => x.trim()).length} p).` : `1 p per sak på rätt plats, totalt ${q.items.filter(x => x.trim()).length} p.`}</p>`
        : q.kind === 'seg' ? `
          <label>Kolumner <span class="mut">(t.ex. Artist och Låt)</span></label>
          <div class="segcols">${q.cols.map((c, j) => `<span class="frow"><input data-f="scol" data-k="${j}" value="${esc(c)}" placeholder="Kolumnens namn" aria-label="Kolumn ${j + 1}" ${dis}>${q.cols.length > 1 && !dis ? `<button class="ico" data-a="scoldel" data-k="${j}" aria-label="Ta bort kolumnen">✕</button>` : ''}</span>`).join('')}
            ${q.cols.length < SEG_MAX_COLS && !dis ? '<button class="link" data-a="scoladd">+ Kolumn</button>' : ''}</div>
          <div class="segopts"><label>Rader <input type="number" min="1" max="${SEG_MAX_ROWS}" data-f="srows" value="${q.rows}" ${dis}></label>
            <label class="chk"><input type="checkbox" data-f="sany" ${q.any ? 'checked' : ''} ${dis}> Valfri ordning</label></div>
          <p class="mut">${q.any ? 'Raderna får stå i vilken ordning som helst. Appen parar ihop varje rad med rätt facit.' : 'Varje rad måste stå på rätt plats.'} 1 p per ruta, totalt ${q.rows * q.cols.length} p.</p>
          <label>Rätt svar</label>
          <table class="segtab"><thead><tr><th></th>${q.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
            ${q.facit.map((row, r) => `<tr><td class="mut">${r + 1}</td>${row.map((v, j) => `<td><input data-f="sfacit" data-k="${r}" data-j="${j}" value="${esc(v)}" aria-label="Rad ${r + 1}, ${esc(q.cols[j])}" ${dis}></td>`).join('')}</tr>`).join('')}</tbody></table>`
        : q.kind === 'tf' ? `
          <label>Rätt svar</label>
          <div class="tfpick">${TF.map((o, i) => `<button class="${q.facit === o ? 'on' : ''} ${i ? 'no' : 'yes'}" data-a="tfright" data-v="${o}" aria-pressed="${q.facit === o}" ${dis}>${i ? '✗' : '✓'} ${o}</button>`).join('')}</div>
          ${q.facit ? '' : '<p class="mut">Välj om påståendet är sant eller falskt.</p>'}`
        : `
          <label>Alternativ <span class="mut">(klicka i rundeln vid rätt svar)</span></label>
          ${q.options.map((o, i) => `<div class="frow">
            <input type="radio" name="right" data-f="right" data-k="${i}" ${o.trim() && o.trim() === (q.facit || '').trim() ? 'checked' : ''} aria-label="Rätt svar" ${dis}>
            <input data-f="opt" data-k="${i}" value="${esc(o)}" placeholder="Alternativ ${i + 1}" aria-label="Alternativ ${i + 1}" ${dis}>
            ${q.options.length > 2 && !dis ? `<button class="ico" data-a="odel" data-k="${i}" aria-label="Ta bort alternativet">✕</button>` : ''}</div>`).join('')}
          ${q.options.length < 6 && !dis ? '<button class="link" data-a="oadd">+ Ett alternativ till</button>' : ''}`}
        <p class="mut hint">🔒 Facit syns bara här, aldrig på storbilden eller i mobilerna.</p>
        <div class="tmrset"><label class="chk"><input type="checkbox" data-f="timeron" ${s.timer ? 'checked' : ''}> ⏱️ Timer på frågan</label>
          ${s.timer ? `<div class="tmrpick">${[20, 30, 45, 60, 90, 120].map(v => `<button class="${Number(s.timer) === v ? 'on' : ''}" data-a="tmrsec" data-v="${v}">${v < 60 ? v + ' s' : v % 60 ? `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}` : v / 60 + ' min'}</button>`).join('')}
            <label>eller <input type="number" min="5" max="3600" step="5" data-f="timer" value="${Number(s.timer)}" aria-label="Sekunder"> s</label></div>
          <p class="mut">Timern startar när ${q.kind === 'live' ? 'ni skickar frågan' : 'frågan visas på storbilden'}. När tiden är slut låses frågan: lagets låsta svar, annars majoriteten, annars kaptenens och sist styrmannens. Skeppsklockan slår två slag.${s.ref?.g ? '' : ' Sedan stängs frågan av sig själv.'}</p>`
          : `<p class="mut">Ingen timer. Frågan är öppen tills du stänger ${s.ref?.g ? 'rundan' : 'den'}.</p>`}</div>`
    }
    $('panel').innerHTML = `
      <div class="seg kinds">${KINDS.map(([v, l]) => `<button class="${k === v ? 'on' : ''}" data-a="kind" data-v="${v}" ${started && v !== k ? `disabled title="Låst: quizet har börjat"` : ''}>${l}</button>`).join('')}</div>
      ${started ? lockBox() : ''}
      <label for="ptr">Övergång när slajden visas</label>
      <select id="ptr" data-f="transition">${TRANSITIONS.map(([v, l]) => `<option value="${v}" ${(s.transition || 'none') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="audsec"><label>🔊 Ljud på slajden <span class="mut">(spelas från Kör quiz, aldrig i mobilerna)</span></label>
        ${(s.audio || []).map((a, i) => `<div class="arow">
          <input data-f="aname" data-k="${i}" value="${esc(a.name)}" aria-label="Ljudfilens namn">
          <audio controls preload="none" src="${esc(a.url)}"></audio>
          <button class="ico" data-a="adel" data-k="${i}" aria-label="Ta bort ${esc(a.name)}" title="Ta bort">✕</button></div>`).join('')}
        ${s.audio?.length ? '' : `<p class="mut">Inget ljud än. Tryck på <b>+ Ljud</b> uppe till vänster eller dra in en ljudfil på slajden (högst ${AUDIO_MAX_MB} MB).</p>`}</div>
      <h3>${k === 'question' ? `Fråga ${s.ref?.n || ''}` : k === 'round' ? `Runda ${s.ref?.g || ''}` : 'Vanlig slajd'}</h3>
      ${body}<div id="qstatus"></div>`
    drawStatus(); drawSldHint()
  }

  // Ligger frågan i en runda? Bocka ur för att avsluta rundan före den här frågan, bocka i för att ta med den.
  const groupBefore = s => deck.slides.slice(0, deck.slides.indexOf(s)).findLast(x => kindOf(x) === 'round')
  function groupBox(s, dis) {
    const r = groupBefore(s)
    if (!r) return '<p class="mut">Frågan öppnas för lagen när den visas på storbilden.</p>'
    const first = s.ref?.g && s.ref.q === 1   // rundans första fråga hör alltid till den
    return `<label class="chk"><input type="checkbox" data-a="ingroup" ${s.ref?.g ? 'checked' : ''} ${dis || (first ? 'disabled' : '')}> Hör till rundan ”${esc(r.title || 'Rundans namn')}”</label>
      <p class="mut">${s.ref?.g ? first ? 'Rundans första fråga. Lagen ser rundans alla frågor samtidigt.' : 'Lagen ser rundans alla frågor samtidigt. Bocka ur om rundan ska sluta före den här frågan.' : 'Frågan står för sig själv och öppnas när den visas på storbilden.'}</p>`
  }

  // Quizet har börjat: förklara direkt under knapparna varför det inte går att byta, och hur man låser upp
  const lockBox = () => `<div class="plock"><p><b>🔒 Frågorna är låsta</b> eftersom quizet redan har börjat. Då går det inte att göra slajdar till frågor eller rundstarter, eller ändra frågorna. Text, bilder och utseende går fortfarande att ändra.</p>
      <p>Har du bara testkört? Nollställ svar och poäng i Kör quiz, så låses allt upp igen.</p>
      <a class="btnlink" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}#nollstall">Nollställ i Kör quiz</a></div>`

  // Hur det går med frågorna i quizet
  function drawStatus() {
    const el = $('qstatus'); if (!el) return
    if (started) { el.innerHTML = ''; return }
    if (!deck.quizInSlides) { el.innerHTML = oldCount ? `<p class="mut">Quizets ${oldCount} frågor ligger än så länge i frågeredigeraren.</p>` : ''; return }
    const rounds = quizFromDeck(deck), errs = check(rounds), n = rounds.reduce((x, r) => x + r.questions.length, 0), g = rounds.filter(r => !r.solo).length
    el.innerHTML = errs.length
      ? `<p class="msg"><b>Inte klart än:</b> ${esc(errs[0])}${errs.length > 1 ? ` (och ${errs.length - 1} till)` : ''}. Frågorna sparas i quizet när allt är ifyllt.</p>`
      : `<p class="ok">${n} ${n === 1 ? 'fråga' : 'frågor'}${g ? `, ${g} ${g === 1 ? 'samlad runda' : 'samlade rundor'}` : ''}${dirty || saving ? '' : ' · sparat i quizet ✓'}</p>`
  }

  function drawNotes() { const n = $('notes'); n.value = slide()?.notes || ''; n.disabled = !slide() }
  function drawAll() { drawThumbs(); drawStage(); drawTools(); drawPanel(); drawNotes() }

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
  const needAsk = v => v !== 'slide' && !deck.quizInSlides && oldCount > 0

  app.addEventListener('click', async e => {
    if (pop && !e.target.closest('.popwrap')) { pop = null; drawTools() }
    const b = e.target.closest('[data-a]'); if (!b) return
    const a = b.dataset.a, s = slide()
    // Format gäller det markerade. Allt annat gäller hela rutan, då är man klar med att skriva.
    if (ed && a !== 'pop' && !['smaller', 'bigger'].includes(a) && !(a === 'tog' && FMT.includes(b.dataset.v)) && !(a === 'col' && b.dataset.k === 'color')) endWrite()
    if (a === 'go') { if (+b.dataset.n !== cur) { cur = +b.dataset.n; sels = []; askImport = null; drawAll() } return }
    if (a === 'import') return importOld()
    if (a === 'noask') { askImport = null; drawPanel(); return }
    if (a === 'replace') { const v = askImport; askImport = null; return edit(() => { if (v.add) { deck.slides.splice(cur + 1, 0, blankSlide()); cur = deck.slides.length === 1 ? 0 : cur + 1 } makeKind(v.kind) }) }
    if (a === 'add') {
      const v = b.dataset.v || 'slide'
      if (needAsk(v)) { if (!s) return importOld(); askImport = { kind: v, add: true }; drawPanel(); return }
      return edit(() => { const n = blankSlide(); deck.slides.splice(cur + 1, 0, n); cur = deck.slides.length === 1 ? 0 : cur + 1; sels = []; if (v !== 'slide') makeKind(v, n) })
    }
    if (a === 'pop') { pop = pop === b.dataset.v ? null : b.dataset.v; drawTools(); if (pop === 'video') { loadUsage(); $('vlink')?.focus() } return }
    if (a === 'img') { $('fimg').click(); return }
    if (a === 'aadd') { $('faud').click(); return }
    if (a === 'vfile') { pop = null; drawTools(); if (s) $('fvid').click(); return }
    if (a === 'vlink') {
      const v = parseVideoLink($('vlink')?.value)
      if (!v) { toast('Det där ser inte ut som en länk till YouTube eller Vimeo'); return }
      pop = null; if (!s) return; return addVideo({ embed: v })
    }
    if (a === 'adel') { const k = +b.dataset.k; edit(() => { slide().audio.splice(k, 1); if (!slide().audio.length) delete slide().audio }); return }
    if (a === 'bgimg') { $('fbg').click(); return }
    if (!s) return
    if (a === 'kind') {
      const v = b.dataset.v; if (v === kindOf(s)) return
      if (needAsk(v)) { askImport = { kind: v }; drawPanel(); return }
      return edit(() => { if (v === 'slide') s.kind = 'slide'; else makeKind(v) })
    }
    if (a === 'up' || a === 'down') return edit(() => { const j = cur + (a === 'up' ? -1 : 1); [deck.slides[cur], deck.slides[j]] = [deck.slides[j], deck.slides[cur]]; cur = j; settle(deck, cur) })
    if (a === 'dup') return edit(() => { deck.slides.splice(cur + 1, 0, { ...structuredClone(s), id: uid() }); cur++; sels = []; settle(deck, cur) })
    if (a === 'del') {
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Säker?'; clearTimeout(armT); armT = setTimeout(drawThumbs, 3000); return }
      return edit(() => { deck.slides.splice(cur, 1); cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sels = [] })
    }
    // Frågan i panelen
    const q = s.q
    // Bocka ur: rundan slutar före den här frågan. Bocka i: den här (och de ensamma däremellan) kommer med i rundan.
    if (a === 'ingroup') return edit(() => {
      const r = groupBefore(s), i = deck.slides.indexOf(s)
      if (s.ref?.g) s.solo = true
      else for (const x of deck.slides.slice(deck.slides.indexOf(r) + 1, i + 1)) delete x.solo
    })
    if (a === 'qkind' && q && q.kind !== b.dataset.v) return edit(() => { s.q = blankQ(b.dataset.v, q.label); setKind(s, 'question') })
    if (a === 'fadd') return edit(() => { if (q.fields.length === 1 && q.fields[0] === 'Svar') q.fields[0] = 'Låt'; q.fields.push(q.fields.length === 1 ? 'Artist' : ''); q.facit.push('') })
    if (a === 'fdel') return edit(() => { q.fields.splice(+b.dataset.k, 1); q.facit.splice(+b.dataset.k, 1); if (q.fields.length === 1) q.fields[0] = 'Svar' })
    if (a === 'mob') { mobile = !mobile; localStorage.setItem('mobilvy', mobile ? '1' : '0'); drawTools(); drawPhone(); return }
    if (a === 'iadd') return edit(() => { q.items.push('') })
    if (a === 'idel') return edit(() => { q.items.splice(+b.dataset.k, 1) })
    if (a === 'iup' || a === 'idown') return edit(() => { const i = +b.dataset.k, j = i + (a === 'iup' ? -1 : 1); [q.items[i], q.items[j]] = [q.items[j], q.items[i]] })
    if (a === 'scoladd') return edit(() => { q.cols.push(''); segFix(q) })
    if (a === 'scoldel') return edit(() => { const j = +b.dataset.k; q.cols.splice(j, 1); q.facit.forEach(r => r.splice(j, 1)); segFix(q) })
    if (a === 'pinimg') { $('fpin')?.click(); return }
    if (a === 'tfright') return edit(() => { q.facit = b.dataset.v })
    if (a === 'bzmode') return edit(() => { q.mode = b.dataset.v === 'write' ? 'write' : 'shout' })
    if (a === 'tmrsec') return edit(() => { s.timer = +b.dataset.v })
    if (a === 'oadd') return edit(() => { q.options.push('') })
    if (a === 'odel') return edit(() => { if (q.facit === q.options[+b.dataset.k]) q.facit = ''; q.options.splice(+b.dataset.k, 1) })
    // Texter och bilder på slajden
    if (a === 'text') return edit(() => { s.items.push(textItem('Skriv här', { size: 4, bold: false, y: 40, h: 20 })); sels = [s.items.length - 1] })
    if (a === 'bgoff') return edit(() => { s.bgImage = null }, 'stage')
    if (a === 'shape') { pop = null; return addCopies([shapeItem(b.dataset.v)]) }
    if (a === 'col') { remember(b.dataset.v); if (b.dataset.k === 'color') return fmtEdit(() => ({ color: b.dataset.v })); return edit(() => setProp(b.dataset.k, b.dataset.v), 'stage') }
    if (a === 'gdir') return edit(() => setProp(b.dataset.k, b.dataset.v), 'stage')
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
    if (a === 'write') return writeIn(sels[0])
    if (a === 'smaller' || a === 'bigger') return fmtEdit(f => ({ size: round(clamp(f.size * (a === 'bigger' ? 1.15 : 1 / 1.15), 1, 20)) }))
    if (a === 'align') { pop = null; return edit(() => { it.align = b.dataset.v }, 'stage') }
    if (a === 'tog' && FMT.includes(b.dataset.v)) { const k = b.dataset.v, f = fmtNow(it), on = !f[k] || f.mixed.has(k); return fmtEdit(() => ({ [k]: on })) }
    if (a === 'tog') return edit(() => { it[b.dataset.v] = !it[b.dataset.v] }, 'stage')
    if (a === 'valign') { pop = null; return edit(() => { it.valign = b.dataset.v }, 'stage') }
    if (a === 'fit') return edit(() => { it.fit = b.dataset.v }, 'stage')
  })

  // Dra och släpp slajdarna i listan till vänster
  let dragFrom = null
  const thumbs = $('thumbs')
  const clearDrop = () => thumbs.querySelectorAll('.dropbefore, .dropafter, .dragging').forEach(el => el.classList.remove('dropbefore', 'dropafter', 'dragging'))
  thumbs.addEventListener('dragstart', e => {
    const th = e.target.closest('.th'); if (!th) return
    dragFrom = +th.dataset.n
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFrom))
    th.classList.add('dragging')
  })
  thumbs.addEventListener('dragover', e => {
    const th = e.target.closest('.th'); if (dragFrom == null || !th) return
    e.preventDefault()
    const r = th.getBoundingClientRect(), before = e.clientY < r.top + r.height / 2
    thumbs.querySelectorAll('.dropbefore, .dropafter').forEach(el => el.classList.remove('dropbefore', 'dropafter'))
    th.classList.add(before ? 'dropbefore' : 'dropafter')
  })
  thumbs.addEventListener('dragend', () => { dragFrom = null; clearDrop() })
  thumbs.addEventListener('drop', e => {
    const th = e.target.closest('.th'); if (dragFrom == null || !th) return
    e.preventDefault()
    const before = th.classList.contains('dropbefore'), from = dragFrom
    let to = +th.dataset.n + (before ? 0 : 1)
    dragFrom = null; clearDrop()
    if (from < to) to--
    if (to === from) return
    // När quizet har börjat får rundor och frågor inte byta plats
    const was = JSON.stringify(quizFromDeck(deck))
    const moved = [...deck.slides]; moved.splice(to, 0, moved.splice(from, 1)[0])
    if (started && JSON.stringify(quizFromDeck({ slides: structuredClone(moved) })) !== was) { quizFromDeck(deck); toast('Quizet har börjat, så frågorna och rundorna kan inte flyttas'); return }
    quizFromDeck(deck)
    edit(() => { deck.slides = moved; cur = to; sels = []; settle(deck, to) })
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
    if (f === 'title') s.title = v
    if (f === 'label') q.label = v
    if (f === 'field') q.fields[k] = v
    if (f === 'facit') q.facit[k] = v
    if (f === 'opt') { if (q.facit && q.facit.trim() === q.options[k].trim()) q.facit = v; q.options[k] = v }
    if (f === 'right') q.facit = q.options[k]
    if (f === 'scol') { q.cols[k] = v; drawPanelHead() }
    if (f === 'oitem') q.items[k] = v
    if (f === 'sl') { q[e.target.dataset.p] = v; drawSldHint() }
    if (f === 'pn') q[e.target.dataset.p] = v
    if (f === 'bset') q[e.target.dataset.p] = v
    if (f === 'bzans') q.answer = v
    if (f === 'sfacit') q.facit[k][+e.target.dataset.j] = v
    if (f === 'srows' || f === 'sany' || f === 'oall') return   // sparas när rutan ändrats klart (change)
    changed(); drawStage(); drawThumb(cur)
  })

  // Antal rader och valfri ordning: rita om panelen när värdet är klart
  // Fäst svar: ladda upp bilden och klicka ut rätt punkt
  $('panel').addEventListener('change', async e => {
    if (e.target.id !== 'fpin') return
    const file = e.target.files?.[0], s = slide(); e.target.value = ''
    if (!file || s?.q?.kind !== 'pin') return
    $('saved').textContent = 'Laddar upp bilden…'
    try {
      const { url, ratio, kb } = await uploadImage(file, quiz.id)
      edit(() => { s.q.img = url; s.q.ar = Math.round(1000 / ratio) / 1000; s.q.x = null; s.q.y = null })
      toast(`Bilden är uppladdad (${kb} kB)`)
    } catch (err) { toast(nice(err)); $('saved').textContent = 'Bilden kom inte upp' }
  })
  $('panel').addEventListener('click', e => {
    const box = e.target.closest('.pinedit.on .pinbox'), q = slide()?.q; if (!box || q?.kind !== 'pin') return
    const b = box.getBoundingClientRect(), r = v => Math.round(Math.max(0, Math.min(100, v)) * 10) / 10
    edit(() => { q.x = r((e.clientX - b.left) / b.width * 100); q.y = r((e.clientY - b.top) / b.height * 100) })
  })
  $('panel').addEventListener('change', e => {
    if (e.target.dataset.f === 'pn' || e.target.dataset.f === 'bset') { drawPanel(); return }
    if (e.target.dataset.f === 'timeron') { const s = slide(); if (s) edit(() => { if (e.target.checked) s.timer = 60; else delete s.timer }); return }
    if (e.target.dataset.f === 'timer') { drawPanel(); return }
    const f = e.target.dataset.f, q = slide()?.q; if (!q) return
    if (f === 'srows') edit(() => { q.rows = e.target.value; segFix(q) })
    if (f === 'sany') edit(() => { q.any = e.target.checked })
    if (f === 'oall') edit(() => { q.all = e.target.checked })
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

  // Anteckningarna: sparas medan man skriver
  $('notes').addEventListener('focus', () => snap())
  $('notes').addEventListener('input', e => { if (slide()) { slide().notes = e.target.value; changed() } })

  // ---------- Ändra det som är markerat ----------
  const recent = []   // färgerna man nyss valt, visas först bland prickarna
  const remember = c => { const h = hexOf(c); if (!h) return; const i = recent.indexOf(h); if (i >= 0) recent.splice(i, 1); recent.unshift(h); recent.length = Math.min(recent.length, 8) }
  const ratioOf = i => { const m = elOf(i)?.querySelector('img'); return m?.naturalWidth ? m.naturalWidth / m.naturalHeight : 0 }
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
    $('tools').querySelectorAll(`[data-f="${f}"]`).forEach(x => { if (x !== el) x.value = x.dataset.hex != null ? v.toUpperCase() : v })
    if (/^#/.test(v)) $('tools').querySelectorAll(`[data-sw="${f}"]`).forEach(x => { x.classList.remove('none'); x.style.background = v })
    if (f === 'border') $('tools').querySelectorAll('[data-f="borderW"]').forEach(x => { if (x.value === '0') x.value = String(picks()[0]?.borderW || 2) })
    changed(); if (ed) edDraw(); else if (f.startsWith('bg')) drawStage(); else { redraw(); markPeers(); drawPhone() } drawThumb(cur)
  }
  $('tools').addEventListener('input', e => {
    const el = e.target, f = el.dataset.f; if (!f || f === 'size') return   // storleken gäller när den är färdigskriven
    let v = el.value
    if (el.dataset.hex != null) { v = hexOf(v, false); if (!v) return }   // halvskriven kod
    if (['number', 'range'].includes(el.type) && (v === '' || !Number.isFinite(Number(v)))) return
    toolInput(el, v)
  })
  $('tools').addEventListener('change', e => {
    const el = e.target, f = el.dataset.f
    if (el.dataset.hex != null) {
      const v = hexOf(el.value)
      if (!v) { toast('Skriv en hexkod som #FFCF33'); const c = $('tools').querySelector(`input[type=color][data-f="${f}"]`); el.value = c?.value.toUpperCase() || ''; colorSnap = false; return }
      const c = $('tools').querySelector(`input[type=color][data-f="${f}"]`)
      if (c?.value !== v) toolInput(el, v)
      el.value = v.toUpperCase()
    }
    if (f === 'size') { const v = round(clamp(Number(String(el.value).replace(',', '.')) || 0, 0, 20)); if (v >= 1) toolInput(el, v); else el.value = '' }
    colorSnap = false
    if (ed && FMT.includes(f)) setTimeout(() => { if (ed && !toolsDown) edSelect(true) })   // tillbaka till texten
    if (/^#/.test(el.value)) remember(el.value)
    if (ed && (el.dataset.grad || el.dataset.fx)) endWrite(false)
    if (el.dataset.grad) {
      const k = el.dataset.grad, bg = k === 'bg', on = el.checked, s = slide()
      return edit(() => { if (bg) { if (on) { s.bg2 = darker(s.bg || DEFAULT_BG); s.bgA = '180' } else { delete s.bg2; delete s.bgA } }
        else for (const it of free()) { if (on) { it.fill2 = darker(it.fill); it.ga = '180' } else { delete it.fill2; delete it.ga } } }, 'stage')
    }
    if (el.dataset.fx) return edit(() => { for (const it of free()) if (el.checked) it.shadow = true; else delete it.shadow }, 'stage')
    if (el.type === 'range') el.blur()   // så att piltangenterna och Delete gäller slajden igen
    if (f === 'borderW') drawTools()
  })
  $('tools').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target.dataset.hex != null || e.target.dataset.f === 'size')) e.target.blur()
    if (e.key === 'Escape' && pop) { e.stopPropagation(); pop = null; drawTools() }
  })

  function removePicked() { if (free().length) edit(() => { const its = free(); slide().items = slide().items.filter(x => !its.includes(x)); sels = []; cropping = null }, 'stage') }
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
      const s = slide(), gs = new Map(), made = list.map(x => { const c = structuredClone(x); delete c.bind; delete c.id; delete c.lock; if (c.group) { if (!gs.has(c.group)) gs.set(c.group, uid()); c.group = gs.get(c.group) } return c })
      while (made.some(c => s.items.some(i => i.x === c.x && i.y === c.y))) for (const c of made) { c.x = round(c.x + 3); c.y = round(c.y + 3) }
      sels = made.map((_, k) => s.items.length + k); s.items.push(...made)
    }, 'stage')
  }

  // ---------- Beskära ----------
  function startCrop() {
    const it = item(); if (it?.type !== 'image' || it.lock || !url0(it.src)) return
    const ratio = ratioOf(sels[0]); if (!ratio) { toast('Vänta tills bilden har laddat klart'); return }
    pop = null
    const go = () => { cropping = { id: it.id, ratio } }
    if (it.crop) { go(); drawSel(); drawTools() } else edit(() => { toCrop(it); go() }, 'stage')
  }
  const url0 = u => /^https:/.test(u || '')
  function endCrop() { if (!cropping) return; cropping = null; pop = null; drawSel(); drawTools() }

  // ---------- Ladda upp bilder ----------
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
  async function uploadVideoFile(file, at = null) {
    const s = slide(); if (!file || !s) return
    try {
      const v = await uploadVideo(file, quiz.id, t => { $('saved').textContent = t })
      if (slide() !== s) { cur = deck.slides.indexOf(s) }   // lägg den på slajden man började på
      addVideo({ src: v.src, poster: v.poster, name: v.name }, v.ratio, at)
      toast(`${v.name} är uppladdad (${v.mb.toFixed(1)} MB)`); usage = null; loadUsage()
    } catch (err) { toast(nice(err)); $('saved').textContent = 'Videon kom inte upp' }
  }
  // Hur mycket av gratisutrymmet (1 GB) som används
  let usage = null
  const usageText = () => `Använt ${usage < 1024 ** 3 ? Math.round(usage / 1024 ** 2) + ' MB' : (usage / 1024 ** 3).toFixed(2) + ' GB'} av 1 GB${usage > 0.8 * 1024 ** 3 ? ' – snart fullt, dags för Cloudflare' : ''}`
  async function loadUsage() { try { usage = Number(await call('media_usage')) || 0; const u = $('usage'); if (u) u.textContent = usageText() } catch {} }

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
  async function uploadFile(file, { asBg = false, at = null } = {}) {
    if (!file || !slide()) return
    $('saved').textContent = 'Laddar upp bilden…'
    try {
      const { url, ratio, kb } = await uploadImage(file, quiz.id)
      if (asBg) edit(() => { slide().bgImage = url }, 'stage'); else placeImage(url, ratio, at)
      toast(`Bilden är uppladdad (${kb} kB)`)
    } catch (err) { toast(nice(err)); $('saved').textContent = 'Bilden kom inte upp' }
  }
  async function upload(input, asBg) { const file = input.files?.[0]; input.value = ''; await uploadFile(file, { asBg }) }
  $('fimg').addEventListener('change', e => upload(e.target, false))
  $('fbg').addEventListener('change', e => upload(e.target, true))
  $('fvid').addEventListener('change', e => { const f = e.target.files?.[0]; e.target.value = ''; uploadVideoFile(f) })
  $('faud').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; uploadAudioFiles(f) })
  // Ljudfiler laddas upp en i taget och läggs på slajden som är vald när man började
  async function uploadAudioFiles(files) {
    const s = slide(); if (!s || !files.length) return
    for (const [i, file] of files.entries()) {
      $('saved').textContent = `Laddar upp ljud${files.length > 1 ? ` ${i + 1} av ${files.length}` : ''}…`
      try {
        const { id, url, name, kb } = await uploadAudio(file, quiz.id)
        edit(() => { (s.audio ||= []).push({ id, url, name }) })
        toast(`${name} är uppladdad (${kb > 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' kB'})`)
      } catch (err) { toast(nice(err)); $('saved').textContent = 'Ljudet kom inte upp' }
    }
  }

  // Dra in en bild: en fil från datorn eller en bild från en annan webbsida
  const stagePos = e => { const r = $('stage').querySelector('.stage')?.getBoundingClientRect(); return r ? { x: (e.clientX - r.left) / r.width * 100, y: (e.clientY - r.top) / r.height * 100 } : null }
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
    const sounds = [...e.dataTransfer.files].filter(f => f.type.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg|flac)$/i.test(f.name))
    if (sounds.length) return uploadAudioFiles(sounds)
    const vid = [...e.dataTransfer.files].find(f => f.type.startsWith('video/') || /\.(mp4|m4v|webm|mov)$/i.test(f.name))
    if (vid) return uploadVideoFile(vid, stagePos(e))
    const link = parseVideoLink(e.dataTransfer.getData('text/uri-list').split('\n').find(l => l && !l.startsWith('#')) || e.dataTransfer.getData('text/plain'))
    if (link) return addVideo({ embed: link }, 16 / 9, stagePos(e))
    const at = stagePos(e), file = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'))
    if (file) return uploadFile(file, { at })
    const html = e.dataTransfer.getData('text/html'), src = html.match(/<img[^>]+src="([^"]+)"/i)?.[1]
    const url = (src || e.dataTransfer.getData('text/uri-list').split('\n').find(l => l && !l.startsWith('#')) || '').trim().replace(/&amp;/g, '&')
    if (!url) { toast('Det där gick inte att använda som bild'); return }
    await imageFromWeb(url, at)
  })
  // Hämta bilden och lägg den i appens egen bildmapp, så kvällen inte hänger på en annan webbplats.
  // Vissa webbplatser tillåter inte det. Då används länken direkt, med en varning.
  async function imageFromWeb(url, at) {
    if (url.startsWith('data:image/')) { const b = await (await fetch(url)).blob(); return uploadFile(new File([b], 'bild', { type: b.type }), { at }) }
    if (!/^https:\/\//.test(url)) { toast('Bara bilder från https-adresser går att använda'); return }
    $('saved').textContent = 'Hämtar bilden…'
    try {
      const r = await fetch(url, { mode: 'cors' }); if (!r.ok) throw new Error()
      const b = await r.blob(); if (!b.type.startsWith('image/')) throw new Error()
      return uploadFile(new File([b], 'bild', { type: b.type }), { at })
    } catch {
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
  const typing = () => editing || document.activeElement?.closest?.('input, textarea, select, [contenteditable]')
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
  document.addEventListener('copy', e => { if (typing() || !sels.length) return; e.preventDefault(); e.clipboardData.setData('text/plain', copyItem(false)); toast('Kopierat') })
  document.addEventListener('cut', e => { if (typing() || !sels.length) return; e.preventDefault(); e.clipboardData.setData('text/plain', copyItem(true)) })
  document.addEventListener('paste', e => {
    if (typing() || !slide()) return
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'))
    const text = e.clipboardData?.getData('text/plain') || '', html = e.clipboardData?.getData('text/html') || ''
    e.preventDefault()
    if (file) return uploadFile(file)                            // en bild man kopierat, t.ex. ett skivomslag
    if (text.startsWith(MARK)) return pasteItem()               // något man kopierat här i appen
    const src = html.match(/<img[^>]+src="([^"]+)"/i)?.[1]
    if (src) return imageFromWeb(src.replace(/&amp;/g, '&'))    // en bild kopierad från en webbsida
    const link = parseVideoLink(text)
    if (link) return addVideo({ embed: link })                  // en YouTube- eller Vimeo-länk blir en video
    if (text.trim()) edit(() => { slide().items.push(textItem(text.trim(), { size: 4, bold: false, y: 40, h: 20 })); sels = [slide().items.length - 1] }, 'stage')
  })

  // ---------- Högerklicksmenyn ----------
  function closeCtx() { $('ctx')?.remove() }
  $('stage').addEventListener('contextmenu', e => {
    if (!slide() || editing) return
    e.preventDefault()
    let el = e.target.closest('.si')
    if (el && lockedBy(slide().items[+el.dataset.i])) el = null   // den andra värden har den markerad
    endCrop()
    if (el) { if (!sels.includes(+el.dataset.i)) pick(members(+el.dataset.i)); drawSel(); drawTools() } else if (sels.length) { sels = []; drawSel(); drawTools() }
    const has = !!localStorage.getItem('quiz-urklipp'), its = picks(), it = its[0], lk = its.length && its.every(x => x.lock)
    closeCtx()
    document.body.insertAdjacentHTML('beforeend', `<div id="ctx" class="ctx" role="menu" style="left:${e.clientX}px;top:${e.clientY}px">
      ${it ? `${lk ? '' : '<button data-a="cut" role="menuitem">Klipp ut<kbd>Ctrl+X</kbd></button>'}<button data-a="copy" role="menuitem">Kopiera<kbd>Ctrl+C</kbd></button>` : ''}
      <button data-a="paste" role="menuitem" ${has ? '' : 'disabled'}>Klistra in<kbd>Ctrl+V</kbd></button>
      ${lk ? '<hr><button data-a="lock" role="menuitem">🔓 Lås upp</button>' : it ? `<button data-a="dupitem" role="menuitem">Duplicera<kbd>Ctrl+D</kbd></button><hr>
        ${its.length === 1 && it.type === 'image' ? '<button data-a="crop" role="menuitem">Beskär</button>' : ''}
        ${its.length > 1 ? its.every(x => x.group && x.group === it.group) ? '<button data-a="ungroup" role="menuitem">Dela upp gruppen<kbd>Ctrl+Skift+G</kbd></button>' : '<button data-a="group" role="menuitem">Gruppera<kbd>Ctrl+G</kbd></button>' : ''}
        <button data-a="lock" role="menuitem">Lås</button><hr>
        <button data-a="front" role="menuitem">Lägg längst fram</button>${its.length === 1 ? `<button data-a="forward" role="menuitem">Flytta framåt</button>
        <button data-a="backward" role="menuitem">Flytta bakåt</button>` : ''}<button data-a="back" role="menuitem">Lägg längst bak</button><hr>
        <button data-a="rm" role="menuitem" class="danger">Ta bort<kbd>Delete</kbd></button>`
      : '<hr><button data-a="text" role="menuitem">Ny text här</button>'}</div>`)
    // Håll menyn innanför fönstret
    const m = $('ctx'), r = m.getBoundingClientRect()
    if (r.right > innerWidth) m.style.left = `${innerWidth - r.width - 8}px`
    if (r.bottom > innerHeight) m.style.top = `${innerHeight - r.height - 8}px`
    m.querySelector('button:not(:disabled)')?.focus()
  })
  document.addEventListener('click', e => {
    const b = e.target.closest('#ctx [data-a]')
    if (!b) { if (!e.target.closest('#ctx')) closeCtx(); return }
    const a = b.dataset.a, s = slide(), it = item()
    closeCtx()
    if (a === 'copy') { copyItem(false); toast('Kopierat') }
    if (a === 'cut') copyItem(true)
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
  window.addEventListener('scroll', closeCtx, true)

  // ---------- Markera, dra, ändra storlek och skriva ----------
  const stage = $('stage')
  let drag = null
  const NEAR = 7   // så många skärmpixlar bort snäpper det mot en hjälplinje. Håll ner Alt för att slippa.
  stage.addEventListener('pointerdown', e => {
    if (editing || drag || e.button !== 0 || !slide()) return   // högerklick sköts av menyn
    const its = slide().items, h = e.target.dataset?.h, add = e.ctrlKey || e.metaKey || e.shiftKey
    const el = e.target.closest('.si'), i = el ? +el.dataset.i : -1, one = item()
    const start = (mode, more = {}) => {
      const r = stage.querySelector('.stage').getBoundingClientRect(), k = SW / r.width
      const others = its.filter((x, n) => !sels.includes(n))
      drag = { mode, id: e.pointerId, sx: e.clientX, sy: e.clientY, k, r, targets: snapTargets(others), moved: false, ...more }
      if (mode !== 'marquee') e.preventDefault()
    }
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
    const list = free()
    start('move', { list: list.map(x => ({ it: x, x: x.x, y: x.y })), b: bounds(list), only: had && !add ? group : null })
  })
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
      const m = marquee, hit = slide().items.flatMap((it, i) => { const b = bounds([it]); return !it.lock && b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y ? members(i) : [] })
      pick([...d.keep, ...hit].filter(i => !slide().items[i]?.lock && !members(i).some(n => lockedBy(slide().items[n]))))
      drawSel(); return
    }
    if (d.mode === 'move') {
      let mx = dx, my = dy
      const b = d.b
      if (e.shiftKey) { if (Math.abs(mx) > Math.abs(my)) my = 0; else mx = 0 }   // Skift: rakt i sidled eller höjdled
      mx = clamp(mx, 48 - b.w - b.x, SW - 48 - b.x); my = clamp(my, 48 - b.h - b.y, SH - 48 - b.y)
      const vx = m => [b.x + m, b.x + b.w / 2 + m, b.x + b.w + m], vy = m => [b.y + m, b.y + b.h / 2 + m, b.y + b.h + m]
      if (!(e.shiftKey && !mx)) mx += nearest(vx(mx), T.xs, near)
      if (!(e.shiftKey && !my)) my += nearest(vy(my), T.ys, near)
      guides = near ? { xs: onLines(vx(mx), T.xs), ys: onLines(vy(my), T.ys) } : null
      for (const q of d.list) { q.it.x = round(q.x + mx / SW * 100); q.it.y = round(q.y + my / SH * 100) }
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
    const it = item(); if (!cropping || !it?.crop) return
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
    const el = elOf(i), it = slide().items[i], s = slide(), tx = el?.querySelector('.tx')
    if (!it || !tx) return
    if (locked(s) && (it.bind === 'label' || it.bind === 'title')) { toast('Quizet har börjat, frågan är låst'); return }
    editing = true; snap(); drawSel()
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
    tx.addEventListener('blur', e => {
      // Klickar man i verktygsraden fortsätter man skriva i samma ruta
      if (!ed || toolsDown || e.relatedTarget?.closest?.('#tools')) return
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
    if (box) ed.tx.parentElement.setAttribute('style', box.getAttribute('style'))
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
    if (tools && document.activeElement?.closest?.('#tools')) document.activeElement.blur()
    const before = JSON.stringify(slide()?.q?.label) + slide()?.title
    edSync()
    ed = null; editing = false; CSS.highlights?.delete('marktext')
    changed(); drawStage(); drawThumb(cur)
    if (before !== JSON.stringify(slide()?.q?.label) + slide()?.title) drawPanel()   // annars hinner ett klick i panelen försvinna
    if (tools) drawTools()
  }
  let toolsDown = false
  document.addEventListener('pointerdown', e => {
    toolsDown = !!e.target.closest?.('#tools')
    if (ed && !toolsDown && !ed.tx.contains(e.target)) endWrite()
  }, true)
  document.addEventListener('pointerup', () => setTimeout(() => { toolsDown = false }), true)
  $('tools').addEventListener('mousedown', e => { if (ed && !e.target.closest('input, select, label')) e.preventDefault() })   // knappar tar inte markören från texten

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
    if (editing) {
      if (e.key === 'Escape') { endWrite(); return }
      if (!ed || document.activeElement !== ed.tx || !(e.ctrlKey || e.metaKey)) return
      const c = e.key.toLowerCase(), k = { b: 'bold', i: 'italic', u: 'underline' }[c]
      if (k) { e.preventDefault(); const f = fmtNow(edItem()), on = !f[k] || f.mixed.has(k); fmtEdit(() => ({ [k]: on })) }
      if (c === 'z' || c === 'y') { e.preventDefault(); edUndo(c === 'y' || e.shiftKey) }
      return
    }
    if (e.key === 'Escape' && $('ctx')) { closeCtx(); return }
    if (e.target.closest('input, textarea, [contenteditable]')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); undo(true); return }
    const k = e.key.toLowerCase(), it = sels.length > 0
    if (cropping && (e.key === 'Escape' || e.key === 'Enter')) { e.preventDefault(); endCrop(); return }
    if (mod && k === 'a' && slide()) { e.preventDefault(); endCrop(); pick(slide().items.flatMap((x, i) => x.lock || members(i).some(n => lockedBy(slide().items[n])) ? [] : [i])); drawSel(); drawTools(); return }
    if (mod && k === 'g' && it) { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); return }
    if (mod && k === 'd' && it) { e.preventDefault(); addCopies(picks()); return }
    if (it && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); removePicked(); return }
    if (it && e.key.startsWith('Arrow') && !free().length) { e.preventDefault(); return }
    if (it && e.key.startsWith('Arrow')) {
      e.preventDefault()
      const st = e.shiftKey ? 5 : 0.5
      const mx = { ArrowLeft: -st, ArrowRight: st }[e.key] || 0, my = { ArrowUp: -st, ArrowDown: st }[e.key] || 0
      edit(() => { for (const x of free()) { x.x = round(x.x + mx); x.y = round(x.y + my) } }, 'stage')
      return
    }
    if (!it && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && deck.slides.length) {
      e.preventDefault(); cur = clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, deck.slides.length - 1); askImport = null; drawAll()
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
    $('who').innerHTML = names.map(p => `<span class="wchip"><i style="background:${esc(p.color)}"></i>${esc(p.name)} är här</span>`).join('') + (names.length ? ' · ' : '')
  }

  // Ändringar från den andra värden
  function applyRemote(ops, from) {
    const curId = slide()?.id, mine = picks()
    const wasCur = cur
    // Slajdar där jag har egna ändringar som inte hunnit sparas. De ska jag själv spara, annars kan båda tro att den andra gör det.
    const unsaved = new Set(diffOps(shadow, deck).filter(o => o.op === 'slide').map(o => o.slide.id))
    const before = new Map(ops.filter(o => o.op === 'slide').map(o => [o.slide.id, structuredClone(deck.slides.find(x => x.id === o.slide.id))]))
    // Kopior, så att det du har markerat inte skrivs in i ops:en. Då skulle din ändring räknas som redan skickad och sparad.
    const touched = applyOps(deck, structuredClone(ops))
    deck.slides.forEach(x => { x.kind ||= 'slide'; x.items ||= [] })
    // Det du har markerat är låst för den andra, så din version behålls
    const now = deck.slides.find(x => x.id === curId)
    // (saknas den helt har den andra inte hunnit få den än, t.ex. något du precis klistrat in)
    if (now && touched.has(curId)) for (const m of mine) { const k = now.items.findIndex(it => it.id === m.id); if (k >= 0) now.items[k] = m; else now.items.push(m) }
    // Kopiorna för ångra och det som räknas som sparat följer med
    const slideOps = ops.filter(o => o.op === 'slide' || o.op === 'del')
    const mineIds = new Set(mine.map(m => m.id))
    for (const h of [...history, ...future]) for (const o of slideOps) {
      const old = o.op === 'slide' && h.slides.find(x => x.id === o.slide.id), prev = old && before.get(o.slide.id)
      if (prev) mergeSlide(old, prev, o.slide, mineIds); else applyOps(h, structuredClone([o]))
    }
    for (const sh of [shadow, bshadow]) {
      for (const o of ops) {
        if (sh === shadow && o.op === 'slide' && unsaved.has(o.slide.id)) continue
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
      if (ae?.closest?.('#panel, #notes')) drawStatus(); else { drawPanel(); drawNotes() }
    } else drawStatus()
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
  if (diffOps(shadow, deck).length) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 1500) }   // nya id:n sparas
}
