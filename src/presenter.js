// Presentationsredigeraren: här byggs hela quizet, både slajdarna och frågorna.
// Ungefär som Google Slides: slajdarna till vänster, den valda slajden i mitten och
// en panel till höger där du väljer om slajden är en vanlig slajd, en fråga eller en rundstart.
// Frågorna sparas automatiskt in i quizet, så rättning och ställning fungerar som förut.
import { esc, toast, call, nice } from './ui.js'
import { check, clean } from './editor.js'
import { toSave } from './quizformat.js'
import { FONTS, TRANSITIONS, slideHTML, blankSlide, blankQ, textItem, setKind, applyBinds, quizFromDeck, slidesFromQuiz, uploadImage, uploadAudio, AUDIO_MAX_MB, uploadVideo, parseVideoLink, videoItem, VIDEO_MAX_MB, uid, DEFAULT_BG } from './slides.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const round = v => Math.round(v * 100) / 100
const kindOf = s => s?.kind || 'slide'
const KINDS = [['slide', 'Vanlig slajd'], ['question', 'Fråga'], ['round', 'Rundstart']]

export async function presenterView(app, quiz) {
  document.body.classList.add('pres')
  const back = '/?vard'
  let [deck, src] = await Promise.all([call('get_presentation', { p_quiz: quiz.id }), call('quiz_source', { p_quiz: quiz.id })])
  if (!Array.isArray(deck?.slides)) deck = { slides: [] }
  deck.slides.forEach(s => { s.kind ||= 'slide'; s.items ||= [] })
  const started = src.some(r => r.status !== 'draft')   // quizet har börjat: frågorna är låsta
  const oldCount = src.reduce((n, r) => n + r.questions.length, 0)
  let synced = JSON.stringify(toSave(clean(src.map(r => ({ title: r.title, questions: r.questions.map(q => ({ ...q, label: q.label.replace(/^Fråga \d+ · /, '') })) })))))
  let cur = 0, sel = -1, editing = false, askImport = null
  const history = [], future = []
  quizFromDeck(deck); applyBinds(deck)

  app.innerHTML = `
    <div class="hosthead"><div class="ptitle"><p class="kick">Presentation och frågor</p>
        <input id="qtitle" class="h1in" value="${esc(quiz.title)}" aria-label="Quizets namn" maxlength="80">
        <input id="qdate" type="date" value="${esc(quiz.quiz_date || '')}" aria-label="Datum"></div>
      <p class="mut"><span id="saved">Allt är sparat</span> · <a class="link" href="${back}">Till Mina quiz</a> · <a class="link" href="/?vard&quiz=${encodeURIComponent(quiz.join_code)}">Kör quizet</a></p></div>
    <div class="ptools" id="tools"></div>
    <div class="pz">
      <aside class="thumbs" id="thumbs"></aside>
      <div class="pmain"><div class="ed-stage" id="stage"></div>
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
  function changed() {
    quizFromDeck(deck); applyBinds(deck)
    dirty = true; $('saved').textContent = 'Sparar…'
    clearTimeout(saveT); saveT = setTimeout(save, 700)
    drawStatus()
  }
  async function save() {
    if (saving) { saveT = setTimeout(save, 300); return }
    saving = true; dirty = false
    try {
      await call('save_presentation', { p_quiz: quiz.id, p_deck: deck })
      if (deck.quizInSlides && !started) {
        const rounds = quizFromDeck(deck)
        if (!check(rounds).length) {
          const json = JSON.stringify(toSave(clean(rounds)))
          if (json !== synced) { await call('save_quiz', { p_quiz: quiz.id, p_rounds: JSON.parse(json) }); synced = json }
        }
      }
      if (!dirty) $('saved').textContent = 'Allt är sparat ✓'
    } catch { dirty = true; $('saved').textContent = 'Kunde inte spara. Försöker igen…'; saveT = setTimeout(save, 3000) }
    saving = false
    drawStatus()
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault() })

  // Ångra: spara en kopia av allt innan varje ändring
  function snap() { history.push(JSON.stringify(deck)); if (history.length > 60) history.shift(); future.length = 0 }
  function undo(redo) {
    const from = redo ? future : history, to = redo ? history : future
    if (!from.length) return
    to.push(JSON.stringify(deck)); deck = JSON.parse(from.pop())
    cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sel = -1
    changed(); drawAll()
  }
  // Gör en ändring: kopia för ångra, ändra, spara och rita om
  function edit(fn, what = 'all') {
    snap(); fn(); changed()
    if (what === 'stage') { drawStage(); drawThumb(cur); drawTools() } else drawAll()
  }

  // ---------- Rita ----------
  const badge = s => (kindOf(s) === 'question' ? `<span class="tbadge q">${s.ref ? `R${s.ref.r} · F${s.ref.q}` : 'Fråga'}</span>`
    : kindOf(s) === 'round' ? `<span class="tbadge r">Runda ${s.ref?.r || ''}</span>` : '')
    + (s.audio?.length ? `<span class="tbadge a" title="${s.audio.length} ljudfil${s.audio.length > 1 ? 'er' : ''}">🔊${s.audio.length > 1 ? s.audio.length : ''}</span>` : '')
  const locked = s => started && kindOf(s) !== 'slide'

  function drawThumbs() {
    $('thumbs').innerHTML = deck.slides.map((s, i) => `
      <div class="th${i === cur ? ' on' : ''}" data-a="go" data-n="${i}" id="th-${i}" draggable="true"><span class="thn">${i + 1}</span>${badge(s)}${slideHTML(s)}</div>
      ${i === cur ? `<div class="thtools">
        <button class="ico" data-a="up" ${i && !locked(s) && !locked(deck.slides[i - 1]) ? '' : 'disabled'} aria-label="Flytta slajden upp">↑</button>
        <button class="ico" data-a="down" ${i < deck.slides.length - 1 && !locked(s) && !locked(deck.slides[i + 1]) ? '' : 'disabled'} aria-label="Flytta slajden ner">↓</button>
        <button class="ico" data-a="dup" ${locked(s) ? 'disabled' : ''} aria-label="Kopiera slajden">⧉</button>
        <button class="ico" data-a="del" ${locked(s) ? 'disabled' : ''} aria-label="Ta bort slajden">✕</button></div>` : ''}`).join('') + `
      <div class="addk">${started ? '<button class="sec" data-a="add" data-v="slide">+ Slajd</button>'
        : '<button class="sec" data-a="add" data-v="slide">+ Slajd</button><button class="sec" data-a="add" data-v="question">+ Fråga</button><button class="sec" data-a="add" data-v="round">+ Rundstart</button>'}</div>`
  }
  function drawThumb(i) { const t = $(`th-${i}`); if (t) t.innerHTML = `<span class="thn">${i + 1}</span>${badge(deck.slides[i])}${slideHTML(deck.slides[i])}` }

  function drawStage() {
    const s = slide()
    if (!s) {
      $('stage').innerHTML = `<div class="pempty"><h2>Här bygger du quizet</h2>
        <p>Lägg till slajdar till vänster. Börja gärna med en rundstart och sedan frågorna. ${oldCount && !deck.quizInSlides ? `Du kan också hämta in de ${oldCount} frågor som redan finns i quizet.` : ''}</p>
        <div class="row">${oldCount && !deck.quizInSlides ? `<button class="pri small" data-a="import">Hämta in quizets ${oldCount} frågor</button>` : `<button class="pri small" data-a="add" data-v="round">+ Rundstart</button>`}
          <button class="sec" data-a="add" data-v="slide">+ Vanlig slajd</button></div></div>`
      return
    }
    $('stage').innerHTML = slideHTML(s)
    const el = $('stage').querySelector(`.si[data-i="${sel}"]`)
    if (el) { el.classList.add('sel'); el.insertAdjacentHTML('beforeend', '<span class="hdl" data-h="1"></span>') }
  }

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
        ${s.bgImage ? '<button class="ico" data-a="bgoff" aria-label="Ta bort bakgrundsbilden">✕</button>' : ''}</div></div>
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
    else if (k === 'slide') body = '<p class="mut">En vanlig slajd visas bara, det finns inget att svara på. Gör den till en fråga eller en rundstart ovanför.</p>'
    else if (k === 'round') body = `
      <label for="pt">Rundans namn</label><input id="pt" data-f="title" value="${esc(s.title || '')}" placeholder="Runda 2: Film" ${dis}>
      <p class="mut">Alla slajdar efter den här, fram till nästa rundstart, hör till rundan. ${(() => { const n = deck.slides.filter(x => kindOf(x) === 'question' && x.ref?.r === s.ref?.r).length; return `Rundan har ${n} ${n === 1 ? 'fråga' : 'frågor'}.` })()}</p>`
    else {
      const q = s.q
      body = `
        <div class="seg">${[['text', 'Fritext'], ['mc', 'Flerval']].map(([v, l]) => `<button class="${q.kind === v ? 'on' : ''}" data-a="qkind" data-v="${v}" ${dis}>${l}</button>`).join('')}</div>
        <label for="pl">Frågan <span class="mut">(syns också i mobilen)</span></label>
        <textarea id="pl" data-f="label" rows="2" placeholder="Vem sjöng Euphoria?" ${dis}>${esc(q.label)}</textarea>
        ${q.kind === 'text' ? `
          <label>Rätt svar${q.fields.length > 1 ? ' per fält' : ''}</label>
          ${q.fields.map((f, i) => `<div class="frow">
            ${q.fields.length > 1 ? `<input data-f="field" data-k="${i}" value="${esc(f)}" placeholder="Fält, t.ex. Låt" aria-label="Fältets namn" ${dis}>` : ''}
            <input class="facit" data-f="facit" data-k="${i}" value="${esc(q.facit[i] || '')}" placeholder="Rätt svar" aria-label="Rätt svar" ${dis}>
            ${q.fields.length > 1 && !dis ? `<button class="ico" data-a="fdel" data-k="${i}" aria-label="Ta bort fältet">✕</button>` : ''}</div>`).join('')}
          ${q.fields.length < 4 && !dis ? `<button class="link" data-a="fadd">+ Ett svarsfält till${q.fields.length === 1 ? ' (t.ex. låt och artist)' : ''}</button>` : ''}`
        : `
          <label>Alternativ <span class="mut">(klicka i rundeln vid rätt svar)</span></label>
          ${q.options.map((o, i) => `<div class="frow">
            <input type="radio" name="right" data-f="right" data-k="${i}" ${o.trim() && o.trim() === (q.facit || '').trim() ? 'checked' : ''} aria-label="Rätt svar" ${dis}>
            <input data-f="opt" data-k="${i}" value="${esc(o)}" placeholder="Alternativ ${i + 1}" aria-label="Alternativ ${i + 1}" ${dis}>
            ${q.options.length > 2 && !dis ? `<button class="ico" data-a="odel" data-k="${i}" aria-label="Ta bort alternativet">✕</button>` : ''}</div>`).join('')}
          ${q.options.length < 6 && !dis ? '<button class="link" data-a="oadd">+ Ett alternativ till</button>' : ''}`}
        <p class="mut hint">🔒 Facit syns bara här, aldrig på storbilden eller i mobilerna.</p>`
    }
    $('panel').innerHTML = `
      <div class="seg kinds">${KINDS.map(([v, l]) => `<button class="${k === v ? 'on' : ''}" data-a="kind" data-v="${v}" ${started && (k !== 'slide' || v !== 'slide') && v !== k ? 'disabled' : ''}>${l}</button>`).join('')}</div>
      <label for="ptr">Övergång när slajden visas</label>
      <select id="ptr" data-f="transition">${TRANSITIONS.map(([v, l]) => `<option value="${v}" ${(s.transition || 'none') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="audsec"><label>🔊 Ljud på slajden <span class="mut">(spelas från Kör quiz, aldrig i mobilerna)</span></label>
        ${(s.audio || []).map((a, i) => `<div class="arow">
          <input data-f="aname" data-k="${i}" value="${esc(a.name)}" aria-label="Ljudfilens namn">
          <audio controls preload="none" src="${esc(a.url)}"></audio>
          <button class="ico" data-a="adel" data-k="${i}" aria-label="Ta bort ${esc(a.name)}" title="Ta bort">✕</button></div>`).join('')}
        ${s.audio?.length ? '' : `<p class="mut">Inget ljud än. Tryck på <b>+ Ljud</b> uppe till vänster eller dra in en ljudfil på slajden (högst ${AUDIO_MAX_MB} MB).</p>`}</div>
      <h3>${k === 'question' ? `Fråga ${s.ref?.q || ''} i runda ${s.ref?.r || ''}` : k === 'round' ? `Runda ${s.ref?.r || ''}` : 'Vanlig slajd'}</h3>
      ${body}<div id="qstatus"></div>`
    drawStatus()
  }

  // Hur det går med frågorna i quizet
  function drawStatus() {
    const el = $('qstatus'); if (!el) return
    if (started) { el.innerHTML = '<p class="msg">Quizet har börjat, så frågorna är låsta. Nollställ quizet i värdvyn om du vill ändra dem. Utseendet går att ändra.</p>'; return }
    if (!deck.quizInSlides) { el.innerHTML = oldCount ? `<p class="mut">Quizets ${oldCount} frågor ligger än så länge i frågeredigeraren.</p>` : ''; return }
    const rounds = quizFromDeck(deck), errs = check(rounds), n = rounds.reduce((x, r) => x + r.questions.length, 0)
    el.innerHTML = errs.length
      ? `<p class="msg"><b>Inte klart än:</b> ${esc(errs[0])}${errs.length > 1 ? ` (och ${errs.length - 1} till)` : ''}. Frågorna sparas i quizet när allt är ifyllt.</p>`
      : `<p class="ok">${rounds.length} ${rounds.length === 1 ? 'runda' : 'rundor'}, ${n} ${n === 1 ? 'fråga' : 'frågor'}${dirty || saving ? '' : ' · sparat i quizet ✓'}</p>`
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
    if (a === 'up' || a === 'down') return edit(() => { const j = cur + (a === 'up' ? -1 : 1); [deck.slides[cur], deck.slides[j]] = [deck.slides[j], deck.slides[cur]]; cur = j })
    if (a === 'dup') return edit(() => { deck.slides.splice(cur + 1, 0, { ...structuredClone(s), id: uid() }); cur++; sel = -1 })
    if (a === 'del') {
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Säker?'; setTimeout(() => drawThumbs(), 3000); return }
      return edit(() => { deck.slides.splice(cur, 1); cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sel = -1 })
    }
    // Frågan i panelen
    const q = s.q
    if (a === 'qkind' && q && q.kind !== b.dataset.v) return edit(() => { s.q = blankQ(b.dataset.v, q.label); setKind(s, 'question') })
    if (a === 'fadd') return edit(() => { if (q.fields.length === 1 && q.fields[0] === 'Svar') q.fields[0] = 'Låt'; q.fields.push(q.fields.length === 1 ? 'Artist' : ''); q.facit.push('') })
    if (a === 'fdel') return edit(() => { q.fields.splice(+b.dataset.k, 1); q.facit.splice(+b.dataset.k, 1); if (q.fields.length === 1) q.fields[0] = 'Svar' })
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
    if (started && JSON.stringify(quizFromDeck({ slides: moved })) !== was) { quizFromDeck(deck); toast('Quizet har börjat, så frågorna och rundorna kan inte flyttas'); return }
    quizFromDeck(deck)
    edit(() => { deck.slides = moved; cur = to; sel = -1 })
  })

  // Skriva i panelen: uppdatera frågan utan att rita om panelen, så markören stannar kvar
  $('panel').addEventListener('focusin', e => { if (e.target.dataset.f) snap() })
  $('panel').addEventListener('input', e => {
    const f = e.target.dataset.f, s = slide(); if (!f || !s) return
    const q = s.q, k = +e.target.dataset.k, v = e.target.value
    if (f === 'transition') { s.transition = v; changed(); drawThumb(cur); return }
    if (f === 'aname') { s.audio[k].name = v; changed(); return }
    if (f === 'title') s.title = v
    if (f === 'label') q.label = v
    if (f === 'field') q.fields[k] = v
    if (f === 'facit') q.facit[k] = v
    if (f === 'opt') { if (q.facit && q.facit.trim() === q.options[k].trim()) q.facit = v; q.options[k] = v }
    if (f === 'right') q.facit = q.options[k]
    changed(); drawStage(); drawThumb(cur)
  })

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
    const el = e.target.closest('.si')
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
  })
  const endDrag = () => {
    if (!drag) return
    stage.classList.remove('cx', 'cy')
    if (drag.moved) { drawThumb(cur); changed() }
    drag = null
  }
  stage.addEventListener('pointerup', endDrag)
  stage.addEventListener('pointercancel', endDrag)

  // Dubbelklick på en text: skriv direkt på slajden.
  // Frågetexten och rundans namn hänger ihop med panelen åt båda hållen.
  stage.addEventListener('dblclick', e => {
    const el = e.target.closest('.st-text'); if (!el) return
    const tx = el.querySelector('.tx'), it = item(), s = slide()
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
      if (it.bind === 'label' && s.q) s.q.label = text
      else if (it.bind === 'title') s.title = text
      else { it.text = text; delete it.bind }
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

  drawAll()
}
