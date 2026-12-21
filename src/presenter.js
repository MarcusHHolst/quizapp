// Presentationsredigeraren: här byggs hela quizet, både slajdarna och frågorna.
// Ungefär som Google Slides: slajdarna till vänster, den valda slajden i mitten och
// en panel till höger där du väljer om slajden är en vanlig slajd, en fråga eller en rundstart.
// Frågorna sparas automatiskt in i quizet, så rättning och ställning fungerar som förut.
import { esc, toast, call, nice } from './ui.js'
import { snapshot, diffOps, applyOps } from './deckops.js'
import { createCollab } from './collab.js'
import { check, clean } from './editor.js'
import { toSave } from './quizformat.js'
import { cardHTML, optsHTML, ordHTML, sldHTML, pinHTML, pinBoardHTML, EMPTY_TEXT, EMPTY_MC, EMPTY_ORD, EMPTY_SLD, EMPTY_PIN, EMPTY_BRAIN, brainListHTML, leverHTML } from './qcards.js'
import { sldFmt } from './grade.js'
import { stripNo } from './numbers.js'
import { FONTS, TRANSITIONS, slideHTML, showSlideIn, blankSlide, blankQ, QTYPES, TF, segFix, deckToQuiz, SEG_MAX_ROWS, SEG_MAX_COLS, ORD_MAX, BRAIN_MAX, textItem, setKind, applyBinds, quizFromDeck, settle, slidesFromQuiz, uploadImage, uploadAudio, AUDIO_MAX_MB, uploadVideo, parseVideoLink, videoItem, VIDEO_MAX_MB, uid, DEFAULT_BG } from './slides.js'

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
  let cur = 0, sel = -1, editing = false, askImport = null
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
        <p class="mut hint">Dra för att flytta, och i det gula hörnet för att ändra storlek. Dubbelklicka på en text för att skriva. Högerklicka för fler val. Dra in eller klistra in bilder direkt. Ctrl+Z ångrar.</p>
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
  const item = () => slide()?.items[sel]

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
    cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sel = -1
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

  function drawThumbs() {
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
    const el = $('stage').querySelector(`.si[data-i="${sel}"]`)
    if (el) { el.classList.add('sel'); el.insertAdjacentHTML('beforeend', '<span class="hdl" data-h="1"></span>') }
    $('stage').append(peerLayer)
    markPeers(); announce(); drawPhone()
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
      if (q.kind === 'pin') { const z = { ...deckToQuiz(structuredClone(q)), id: 'pv' }; $('o-pv').innerHTML = q.img ? pinHTML(z, [], { me: 'pv', nameOf: () => '', colorOf: () => '' }) : ''; $('s-pv').textContent = EMPTY_PIN; $('b-pv').innerHTML = '<button class="pri">➕ Lägg ett förslag</button>' }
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

  function drawTools() {
    const s = slide(), it = item()
    const t = !s ? '' : `<div class="prow">
      <div class="pgroup"><button class="sec" data-a="text">+ Text</button><button class="sec" data-a="img">+ Bild</button><button class="sec" data-a="aadd">+ Ljud</button>
        <span class="popwrap"><button class="sec" data-a="pop" data-v="video" aria-expanded="${pop === 'video'}">+ Video</button>
          ${pop === 'video' ? `<span class="popmenu vpop">
            <button class="sec" data-a="vfile">📁 Välj en videofil från datorn</button>
            <span class="mut">Högst ${VIDEO_MAX_MB} MB. MP4 fungerar bäst. Korta klipp i 720p tar 5–15 MB.</span>
            <span class="vlinkrow"><input id="vlink" placeholder="…eller klistra in en YouTube- eller Vimeo-länk" aria-label="Länk till YouTube eller Vimeo"><button class="pri" data-a="vlink">Lägg till</button></span>
            <span class="mut">YouTube kan visa reklam. Egna filer gör aldrig det.</span>
            <span class="mut" id="usage">${usage == null ? '' : usageText()}</span></span>` : ''}</span></div>
      <div class="pgroup"><label class="pcol">Bakgrund <input type="color" data-f="bg" value="${esc(s.bg || DEFAULT_BG)}"></label>
        <button class="sec" data-a="bgimg">${s.bgImage ? 'Byt bakgrundsbild' : 'Bakgrundsbild'}</button>
        ${s.bgImage ? '<button class="ico" data-a="bgoff" aria-label="Ta bort bakgrundsbilden">✕</button>' : ''}</div>
      <div class="pgroup"><button class="${mobile ? 'veto' : 'sec'}" data-a="mob" aria-pressed="${mobile}" title="Se hur slajden och frågan blir i lagens telefoner">📱 Mobilvy</button></div></div>
      <div class="prow">${it ? `<div class="pgroup sel">
        ${it.type === 'text' ? `
          <select data-f="font" class="fontsel" aria-label="Typsnitt">${FONTS.map(f => `<option value="${f}" ${(it.font || 'Rubik') === f ? 'selected' : ''}>${f}</option>`).join('')}</select>
          <span class="tgroup"><button class="ico" data-a="smaller" aria-label="Mindre text">A−</button><span class="mut">${round(it.size)}</span><button class="ico" data-a="bigger" aria-label="Större text">A+</button></span>
          <span class="tgroup">${[['bold', '<b>F</b>', 'Fetstil'], ['italic', '<i>K</i>', 'Kursiv'], ['underline', '<u>U</u>', 'Understruken'], ['strike', '<s>S</s>', 'Överstruken']]
            .map(([k, l, n]) => `<button class="ico${it[k] ? ' armed' : ''}" data-a="tog" data-v="${k}" aria-label="${n}" title="${n}">${l}</button>`).join('')}</span>
          <label class="pcol">Text <input type="color" data-f="color" value="${esc(it.color || '#ffffff')}"></label>
          <span class="tgroup"><label class="pcol">Fyllning <input type="color" data-f="fill" value="${esc(it.fill || '#000000')}"></label>${it.fill ? '<button class="ico" data-a="nofill" aria-label="Ingen fyllning" title="Ingen fyllning">✕</button>' : ''}</span>
          <span class="tgroup"><label class="pcol">Kant <input type="color" data-f="border" value="${esc(it.border || '#ffffff')}"></label>
            <select data-f="borderW" aria-label="Kantens tjocklek">${[[0, 'Ingen'], [2, 'Tunn'], [5, 'Mellan'], [10, 'Tjock']].map(([v, l]) => `<option value="${v}" ${Number(it.borderW || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></span>
          ${popBtn('align', 'Vågrät justering', [['left', 'Vänster'], ['center', 'Centrera'], ['right', 'Höger']], it.align || 'center')}
          ${popBtn('valign', 'Lodrät justering', [['top', 'Överst'], ['middle', 'Mitten'], ['bottom', 'Nederst']], it.valign || 'middle')}
          <label class="pcol">Radavstånd <select data-f="lh">${[1, 1.15, 1.4, 1.7, 2].map(v => `<option value="${v}" ${Number(it.lh || 1.15) === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <button class="ico${it.list ? ' armed' : ''}" data-a="tog" data-v="list" title="Punktlista">• Lista</button>`
        : `<div class="seg"><button class="${it.fit !== 'cover' ? 'on' : ''}" data-a="fit" data-v="contain">Hela ${it.type === 'video' ? 'videon' : 'bilden'}</button><button class="${it.fit === 'cover' ? 'on' : ''}" data-a="fit" data-v="cover">Fyll rutan</button></div>
          ${it.type === 'video' ? `<button class="ico${it.autoplay ? ' armed' : ''}" data-a="tog" data-v="autoplay" title="Videon startar själv när slajden visas på storbilden">▶ Starta av sig själv</button>
            <span class="mut">${it.embed ? { youtube: 'YouTube', vimeo: 'Vimeo' }[it.embed.p] : 'Egen fil'} · styrs från Kör quiz</span>` : ''}`}
        <button class="ico" data-a="front" aria-label="Lägg längst fram">Fram</button><button class="ico" data-a="back" aria-label="Lägg längst bak">Bak</button>
        <button class="ico" data-a="center" aria-label="Centrera">Centrera</button>
        <button class="ico" data-a="rm" aria-label="Ta bort">✕ Ta bort</button></div>` : '<span class="mut">Klicka på en text eller bild för att ändra den.</span>'}</div>`
    $('tools').innerHTML = t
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
        <label for="pl">Frågan <span class="mut">(syns också i mobilen)</span></label>
        <textarea id="pl" data-f="label" rows="2" placeholder="Vem sjöng Euphoria?" ${dis}>${esc(q.label)}</textarea>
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
          <p class="mut">Timern startar när frågan visas på storbilden. När tiden är slut låses frågan: lagets låsta svar, annars majoriteten, annars kaptenens och sist styrmannens. Skeppsklockan slår två slag.${s.ref?.g ? '' : ' Sedan stängs frågan av sig själv.'}</p>`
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
    edit(() => { deck.slides.push(...made); deck.quizInSlides = true; cur = deck.slides.length - made.length; sel = -1; askImport = null })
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
    if (a === 'go') { if (+b.dataset.n !== cur) { cur = +b.dataset.n; sel = -1; askImport = null; drawAll() } return }
    if (a === 'import') return importOld()
    if (a === 'noask') { askImport = null; drawPanel(); return }
    if (a === 'replace') { const v = askImport; askImport = null; return edit(() => { if (v.add) { deck.slides.splice(cur + 1, 0, blankSlide()); cur = deck.slides.length === 1 ? 0 : cur + 1 } makeKind(v.kind) }) }
    if (a === 'add') {
      const v = b.dataset.v || 'slide'
      if (needAsk(v)) { if (!s) return importOld(); askImport = { kind: v, add: true }; drawPanel(); return }
      return edit(() => { const n = blankSlide(); deck.slides.splice(cur + 1, 0, n); cur = deck.slides.length === 1 ? 0 : cur + 1; sel = -1; if (v !== 'slide') makeKind(v, n) })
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
    if (a === 'dup') return edit(() => { deck.slides.splice(cur + 1, 0, { ...structuredClone(s), id: uid() }); cur++; sel = -1; settle(deck, cur) })
    if (a === 'del') {
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Säker?'; setTimeout(() => drawThumbs(), 3000); return }
      return edit(() => { deck.slides.splice(cur, 1); cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sel = -1 })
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
    if (a === 'text') return edit(() => { s.items.push(textItem('Skriv här', { size: 4, bold: false, y: 40, h: 20 })); sel = s.items.length - 1 })
    if (a === 'bgoff') return edit(() => { s.bgImage = null }, 'stage')
    const it = item(); if (!it) return
    if (a === 'smaller' || a === 'bigger') return edit(() => { it.size = round(clamp((it.size || 4) * (a === 'bigger' ? 1.15 : 1 / 1.15), 1, 20)) }, 'stage')
    if (a === 'align') { pop = null; return edit(() => { it.align = b.dataset.v }, 'stage') }
    if (a === 'tog') return edit(() => { it[b.dataset.v] = !it[b.dataset.v] }, 'stage')
    if (a === 'valign') { pop = null; return edit(() => { it.valign = b.dataset.v }, 'stage') }
    if (a === 'nofill') return edit(() => { it.fill = null }, 'stage')
    if (a === 'fit') return edit(() => { it.fit = b.dataset.v }, 'stage')
    if (a === 'front') return edit(() => { s.items.splice(sel, 1); s.items.push(it); sel = s.items.length - 1 }, 'stage')
    if (a === 'back') return edit(() => { s.items.splice(sel, 1); s.items.unshift(it); sel = 0 }, 'stage')
    if (a === 'center') return edit(() => { it.x = round((100 - it.w) / 2); it.y = round((100 - it.h) / 2) }, 'stage')
    if (a === 'rm') return edit(() => { s.items.splice(sel, 1); sel = -1 }, 'stage')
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
    edit(() => { deck.slides = moved; cur = to; sel = -1; settle(deck, to) })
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

  // Färgväljarna: ändra direkt medan man drar i färgen, spara en ångra-kopia när man börjar
  let colorSnap = false
  $('tools').addEventListener('input', e => {
    const f = e.target.dataset.f; if (!f) return
    if (!colorSnap) { snap(); colorSnap = true }
    const it = item(), v = e.target.value
    if (f === 'bg') slide().bg = v
    else if (it) {
      it[f] = ['lh', 'borderW'].includes(f) ? Number(v) : v
      if (f === 'border' && !it.borderW) it.borderW = 2   // väljer man en kantfärg vill man se kanten
    }
    changed(); drawStage(); drawThumb(cur)
  })
  $('tools').addEventListener('change', e => { colorSnap = false; if (['fill', 'border', 'borderW'].includes(e.target.dataset.f)) drawTools() })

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
      sel = s.items.length - 1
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
      sel = s.items.length - 1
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
    const it = item(); if (!it) return null
    const c = structuredClone(it); delete c.bind
    localStorage.setItem('quiz-urklipp', JSON.stringify(c))
    if (cut) edit(() => { slide().items.splice(sel, 1); sel = -1 }, 'stage')
    return MARK + (c.text || 'bild')
  }
  function pasteItem() {
    let c; try { c = JSON.parse(localStorage.getItem('quiz-urklipp')) } catch {}
    if (!c || !slide()) return false
    edit(() => {
      const s = slide()
      // Ligger det redan något på samma plats flyttas kopian en bit, så den syns
      while (s.items.some(i => i.x === c.x && i.y === c.y)) { c.x = round(c.x + 3); c.y = round(c.y + 3) }
      s.items.push(c); sel = s.items.length - 1
    }, 'stage')
    return true
  }
  document.addEventListener('copy', e => { if (typing() || !item()) return; e.preventDefault(); e.clipboardData.setData('text/plain', copyItem(false)); toast('Kopierat') })
  document.addEventListener('cut', e => { if (typing() || !item()) return; e.preventDefault(); e.clipboardData.setData('text/plain', copyItem(true)) })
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
    if (text.trim()) edit(() => { slide().items.push(textItem(text.trim(), { size: 4, bold: false, y: 40, h: 20 })); sel = slide().items.length - 1 }, 'stage')
  })

  // ---------- Högerklicksmenyn ----------
  function closeCtx() { $('ctx')?.remove() }
  $('stage').addEventListener('contextmenu', e => {
    if (!slide() || editing) return
    e.preventDefault()
    let el = e.target.closest('.si')
    if (el && lockedBy(slide().items[+el.dataset.i])) el = null   // den andra värden har den markerad
    if (el) { sel = +el.dataset.i; drawStage(); drawTools() } else if (sel !== -1) { sel = -1; drawStage(); drawTools() }
    const has = !!localStorage.getItem('quiz-urklipp'), it = item()
    closeCtx()
    document.body.insertAdjacentHTML('beforeend', `<div id="ctx" class="ctx" role="menu" style="left:${e.clientX}px;top:${e.clientY}px">
      ${it ? `<button data-a="cut" role="menuitem">Klipp ut<kbd>Ctrl+X</kbd></button><button data-a="copy" role="menuitem">Kopiera<kbd>Ctrl+C</kbd></button>` : ''}
      <button data-a="paste" role="menuitem" ${has ? '' : 'disabled'}>Klistra in<kbd>Ctrl+V</kbd></button>
      ${it ? `<button data-a="dupitem" role="menuitem">Duplicera</button><hr>
        <button data-a="front" role="menuitem">Lägg längst fram</button><button data-a="forward" role="menuitem">Flytta framåt</button>
        <button data-a="backward" role="menuitem">Flytta bakåt</button><button data-a="back" role="menuitem">Lägg längst bak</button><hr>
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
    if (a === 'dupitem' && it) edit(() => { const c = structuredClone(it); delete c.bind; c.x = round(c.x + 3); c.y = round(c.y + 3); s.items.push(c); sel = s.items.length - 1 }, 'stage')
    if (a === 'forward' && it && sel < s.items.length - 1) edit(() => { [s.items[sel], s.items[sel + 1]] = [s.items[sel + 1], s.items[sel]]; sel++ }, 'stage')
    if (a === 'backward' && it && sel > 0) edit(() => { [s.items[sel], s.items[sel - 1]] = [s.items[sel - 1], s.items[sel]]; sel-- }, 'stage')
    if (['front', 'back', 'rm', 'text'].includes(a)) app.querySelector(`#tools [data-a="${a}"]`)?.click()
  })
  window.addEventListener('blur', closeCtx)
  window.addEventListener('scroll', closeCtx, true)

  // ---------- Dra, ändra storlek och skriva ----------
  const stage = $('stage')
  let drag = null
  stage.addEventListener('pointerdown', e => {
    if (editing || e.button !== 0) return   // högerklick sköts av menyn
    const el = e.target.closest('.si')
    if (!el) { if (sel !== -1) { sel = -1; drawStage(); drawTools() } return }
    const i = +el.dataset.i
    const lk = lockedBy(slide().items[i])
    if (lk) { toast(`${lk.name} jobbar med den här just nu`); return }
    if (i !== sel) { sel = i; drawStage(); drawTools() }
    const box = stage.querySelector('.stage').getBoundingClientRect(), it = item()
    drag = { resize: !!e.target.dataset.h, sx: e.clientX, sy: e.clientY, box, start: { ...it }, el: stage.querySelector(`.si[data-i="${sel}"]`), moved: false }
    drag.el.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  stage.addEventListener('pointermove', e => {
    if (!drag) return
    const it = item()
    if (!it) { drag = null; return }
    const dx = (e.clientX - drag.sx) / drag.box.width * 100, dy = (e.clientY - drag.sy) / drag.box.height * 100
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 0.4) return
    if (!drag.moved) { snap(); drag.moved = true }
    const st = drag.start
    if (drag.resize) {
      it.w = round(clamp(st.w + dx, 3, 100 - st.x))
      // Bilder behåller formen, om man inte håller ner Shift
      it.h = (it.type === 'image' || it.type === 'video') && !e.shiftKey ? round(clamp(st.h * it.w / st.w, 3, 100 - st.y)) : round(clamp(st.h + dy, 3, 100 - st.y))
    } else {
      let x = clamp(st.x + dx, -st.w + 3, 97), y = clamp(st.y + dy, -st.h + 3, 97)
      // Snäpp mot mitten av slajden
      if (Math.abs(x + st.w / 2 - 50) < 1.2) x = 50 - st.w / 2
      if (Math.abs(y + st.h / 2 - 50) < 1.8) y = 50 - st.h / 2
      it.x = round(x); it.y = round(y)
      stage.classList.toggle('cx', x === 50 - st.w / 2); stage.classList.toggle('cy', y === 50 - st.h / 2)
    }
    Object.assign(drag.el.style, { left: it.x + '%', top: it.y + '%', width: it.w + '%', height: it.h + '%' })
    live()
  })
  let staleStage = false   // något ändrades av den andra värden medan du drog
  const endDrag = () => {
    if (!drag) return
    if (staleStage) { staleStage = false; setTimeout(() => { drawStage(); drawTools() }) }
    stage.classList.remove('cx', 'cy')
    if (drag.moved) { drawThumb(cur); changed() }
    drag = null
  }
  stage.addEventListener('pointerup', endDrag)
  stage.addEventListener('pointercancel', endDrag)

  // Dubbelklick på en text: skriv direkt på slajden.
  // Frågetexten och rundans namn hänger ihop med panelen åt båda hållen.
  stage.addEventListener('dblclick', e => {
    const el = e.target.closest('.st-text'); if (!el || +el.dataset.i !== sel) return
    const tx = el.querySelector('.tx'), it = item(), s = slide()
    if (!it) return
    if (locked(s) && (it.bind === 'label' || it.bind === 'title')) { toast('Quizet har börjat, frågan är låst'); return }
    editing = true; snap()
    el.classList.add('writing'); el.querySelector('.hdl')?.remove()
    if (it.bind === 'label' && !s.q?.label) tx.textContent = ''
    tx.contentEditable = 'plaintext-only'
    if (tx.contentEditable !== 'plaintext-only') tx.contentEditable = 'true'
    tx.focus()
    document.getSelection().selectAllChildren(tx)
    tx.addEventListener('blur', () => {
      editing = false
      const text = tx.innerText.replace(/\n$/, '')
      // Slajden kan ha bytts ut av den andra värden medan du skrev: skriv i den som gäller nu
      const s2 = deck.slides.find(x => x.id === s.id) || s, it2 = s2.items.find(x => x.id === it.id) || it
      if (it2.bind === 'label' && s2.q) s2.q.label = text
      else if (it2.bind === 'title') s2.title = text
      else { it2.text = text; delete it2.bind }
      changed(); drawStage(); drawThumb(cur); drawPanel()
    }, { once: true })
  })

  // ---------- Tangentbordet ----------
  document.addEventListener('keydown', e => {
    if (editing) { if (e.key === 'Escape') document.activeElement.blur(); return }
    if (e.key === 'Escape' && $('ctx')) { closeCtx(); return }
    if (e.target.closest('input, textarea, [contenteditable]')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); undo(true); return }
    const it = item()
    if (it && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); edit(() => { slide().items.splice(sel, 1); sel = -1 }, 'stage'); return }
    if (it && e.key.startsWith('Arrow')) {
      e.preventDefault()
      const st = e.shiftKey ? 5 : 0.5
      edit(() => {
        if (e.key === 'ArrowLeft') it.x = round(it.x - st)
        if (e.key === 'ArrowRight') it.x = round(it.x + st)
        if (e.key === 'ArrowUp') it.y = round(it.y - st)
        if (e.key === 'ArrowDown') it.y = round(it.y + st)
      }, 'stage')
      return
    }
    if (!it && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && deck.slides.length) {
      e.preventDefault(); cur = clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, deck.slides.length - 1); askImport = null; drawAll()
    }
    if (e.key === 'Escape' && sel !== -1) { sel = -1; drawStage(); drawTools() }
  })

  // ---------- Tillsammans ----------
  // Andra värdar i samma quiz: deras slajd, markering och muspekare syns här
  let peers = []
  const peerLayer = document.createElement('div'); peerLayer.className = 'peerlayer'
  const cursors = new Map()
  const lockedBy = it => it && peers.find(p => p.slide === slide()?.id && p.sel === it.id)
  function announce() { collab?.setState({ slide: slide()?.id || null, sel: item()?.id || null }) }
  function markPeers() {
    const st = $('stage'), s = slide()
    st.querySelectorAll('.peersel').forEach(el => { el.classList.remove('peersel'); el.style.removeProperty('--pc') })
    st.querySelectorAll('.peertag').forEach(el => el.remove())
    if (!s) return
    for (const p of peers) {
      if (p.slide !== s.id || !p.sel) continue
      const el = st.querySelector(`.si[data-i="${s.items.findIndex(it => it.id === p.sel)}"]`); if (!el) continue
      el.classList.add('peersel'); el.style.setProperty('--pc', p.color)
      el.insertAdjacentHTML('beforeend', `<span class="peertag" style="background:${esc(p.color)}">${esc(p.name)}</span>`)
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
    const curId = slide()?.id, selId = item()?.id, mine = item()
    const wasCur = cur
    const touched = applyOps(deck, ops)
    deck.slides.forEach(x => { x.kind ||= 'slide'; x.items ||= [] })
    // Det du har markerat är låst för den andra, så din version behålls
    const now = deck.slides.find(x => x.id === curId)
    if (now && mine && touched.has(curId)) { const k = now.items.findIndex(it => it.id === selId); if (k >= 0) now.items[k] = mine }
    // Kopiorna för ångra och det som räknas som sparat följer med
    const slideOps = ops.filter(o => o.op === 'slide' || o.op === 'del')
    for (const h of [...history, ...future]) applyOps(h, slideOps)
    for (const sh of [shadow, bshadow]) {
      for (const o of ops) {
        if (o.op === 'slide') { sh.slides.set(o.slide.id, JSON.stringify(o.slide)); if (!sh.order.includes(o.slide.id)) sh.order.push(o.slide.id) }
        if (o.op === 'del') { sh.slides.delete(o.id); sh.order = sh.order.filter(id => id !== o.id) }
        if (o.op === 'meta') sh.meta = JSON.stringify(o.meta)
      }
      sh.order = deck.slides.map(x => x.id).filter(id => sh.slides.has(id))
    }
    quizFromDeck(deck); applyBinds(deck)
    // Stå kvar på samma slajd och samma markering
    const ci = deck.slides.findIndex(x => x.id === curId)
    if (curId && ci < 0) { toast(`${from?.name || 'Den andra värden'} tog bort slajden du var på`); cur = clamp(wasCur, 0, Math.max(0, deck.slides.length - 1)); sel = -1 }
    else if (ci >= 0) { cur = ci; sel = selId ? deck.slides[ci].items.findIndex(it => it.id === selId) : -1 }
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
      if (!Array.isArray(fresh?.slides) || dirty || editing) return
      const curId = slide()?.id, selId = item()?.id
      deck = fresh; deck.slides.forEach(x => { x.kind ||= 'slide'; x.items ||= [] })
      shadow = snapshot(deck)
      deck.slides.forEach(x => x.items.forEach((it, k) => { it.id ||= `${x.id}-${k}` }))
      quizFromDeck(deck); applyBinds(deck); bshadow = snapshot(deck)
      history.length = 0; future.length = 0
      const ci = deck.slides.findIndex(x => x.id === curId)
      cur = ci >= 0 ? ci : clamp(cur, 0, Math.max(0, deck.slides.length - 1))
      sel = ci >= 0 && selId ? deck.slides[cur].items.findIndex(it => it.id === selId) : -1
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
      if (lockedBy(item())) { sel = -1; drawStage(); drawTools() }
    },
    onCursor: showCursor,
    onReconnect: resync
  })
  window.addEventListener('online', resync)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resync() })

  drawAll()
  if (diffOps(shadow, deck).length) { dirty = true; clearTimeout(saveT); saveT = setTimeout(save, 1500) }   // nya id:n sparas
}
