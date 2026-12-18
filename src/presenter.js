// Presentationsredigeraren: bygg bilderna som visas på storbilden och i mobilerna.
// Ungefär som Google Slides: bilder till vänster, den valda bilden i mitten.
// Text och bilder flyttas genom att dra, storleken ändras i det gula hörnet,
// och texten skrivs genom att dubbelklicka.
import { esc, toast, call, nice } from './ui.js'
import { slideHTML, blankSlide, textItem, slidesFromQuiz, uploadImage, uid, DEFAULT_BG } from './slides.js'

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const round = v => Math.round(v * 100) / 100

export async function presenterView(app, quiz) {
  document.body.classList.add('pres')
  const back = `/?vard&quiz=${encodeURIComponent(quiz.join_code)}`
  let deck = await call('get_presentation', { p_quiz: quiz.id })
  if (!Array.isArray(deck?.slides)) deck = { slides: [] }
  let cur = 0, sel = -1, editing = false
  const history = [], future = []

  app.innerHTML = `
    <div class="hosthead"><div><p class="kick">Presentation</p><h1>${esc(quiz.title)}</h1></div>
      <p class="mut"><span id="saved">Allt är sparat</span> · <a class="link" href="${back}">Tillbaka till värdvyn</a></p></div>
    <div class="ptools" id="tools"></div>
    <div class="pz">
      <aside class="thumbs" id="thumbs"></aside>
      <div class="pmain"><div class="ed-stage" id="stage"></div>
        <p class="mut hint">Dra för att flytta. Dra i det gula hörnet för att ändra storlek. Dubbelklicka på en text för att skriva. Delete tar bort, Ctrl+Z ångrar.</p></div>
    </div>
    <input type="file" id="fimg" accept="image/*" hidden><input type="file" id="fbg" accept="image/*" hidden>`
  const $ = id => document.getElementById(id)
  const slide = () => deck.slides[cur]
  const item = () => slide()?.items[sel]

  // ---------- Spara ----------
  let saveT, dirty = false, saving = false
  function changed() {
    dirty = true; $('saved').textContent = 'Sparar…'
    clearTimeout(saveT); saveT = setTimeout(save, 700)
  }
  async function save() {
    if (saving) { saveT = setTimeout(save, 300); return }
    saving = true; dirty = false
    try { await call('save_presentation', { p_quiz: quiz.id, p_deck: deck }); if (!dirty) $('saved').textContent = 'Allt är sparat ✓' }
    catch { dirty = true; $('saved').textContent = 'Kunde inte spara. Försöker igen…'; saveT = setTimeout(save, 3000) }
    saving = false
  }
  window.addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault() })

  // Ångra: spara en kopia av allt innan varje ändring
  function snap() { history.push(JSON.stringify(deck)); if (history.length > 60) history.shift(); future.length = 0 }
  function undo(redo) {
    const from = redo ? future : history, to = redo ? history : future
    if (!from.length) return
    to.push(JSON.stringify(deck)); deck = JSON.parse(from.pop())
    cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sel = -1
    drawAll(); changed()
  }
  // Gör en ändring: kopia för ångra, ändra, rita om och spara
  function edit(fn, what = 'all') { snap(); fn(); what === 'stage' ? (drawStage(), drawThumb(cur), drawTools()) : drawAll(); changed() }

  // ---------- Rita ----------
  function drawThumbs() {
    $('thumbs').innerHTML = deck.slides.map((s, i) => `
      <div class="th${i === cur ? ' on' : ''}" data-a="go" data-n="${i}" id="th-${i}"><span class="thn">${i + 1}</span>${slideHTML(s)}</div>
      ${i === cur ? `<div class="thtools">
        <button class="ico" data-a="up" ${i ? '' : 'disabled'} aria-label="Flytta bilden upp">↑</button>
        <button class="ico" data-a="down" ${i < deck.slides.length - 1 ? '' : 'disabled'} aria-label="Flytta bilden ner">↓</button>
        <button class="ico" data-a="dup" aria-label="Kopiera bilden">⧉</button>
        <button class="ico" data-a="del" aria-label="Ta bort bilden">✕</button></div>` : ''}`).join('') + `
      <button class="sec" data-a="add">+ Ny bild</button>
      <button class="link" data-a="fromq">Skapa bilder av frågorna</button>`
  }
  function drawThumb(i) { const t = $(`th-${i}`); if (t) t.innerHTML = `<span class="thn">${i + 1}</span>${slideHTML(deck.slides[i])}` }

  function drawStage() {
    const s = slide()
    if (!s) {
      $('stage').innerHTML = `<div class="pempty"><h2>Presentationen är tom</h2><p>Börja med en tom bild, eller låt appen göra en bild av varje fråga i quizet.</p>
        <div class="row"><button class="pri small" data-a="add">+ Ny bild</button><button class="sec" data-a="fromq">Skapa bilder av frågorna</button></div></div>`
      return
    }
    $('stage').innerHTML = slideHTML(s)
    const el = $('stage').querySelector(`.si[data-i="${sel}"]`)
    if (el) { el.classList.add('sel'); el.insertAdjacentHTML('beforeend', '<span class="hdl" data-h="1"></span>') }
  }

  function drawTools() {
    const s = slide(), it = item()
    const t = !s ? '' : `<div class="prow">
      <div class="pgroup"><button class="sec" data-a="text">+ Text</button><button class="sec" data-a="img">+ Bild</button></div>
      <div class="pgroup"><label class="pcol">Bakgrund <input type="color" data-f="bg" value="${esc(s.bg || DEFAULT_BG)}"></label>
        <button class="sec" data-a="bgimg">${s.bgImage ? 'Byt bakgrundsbild' : 'Bakgrundsbild'}</button>
        ${s.bgImage ? '<button class="ico" data-a="bgoff" aria-label="Ta bort bakgrundsbilden">✕</button>' : ''}</div></div>
      <div class="prow">${it ? `<div class="pgroup sel">
        ${it.type === 'text' ? `
          <button class="ico" data-a="smaller" aria-label="Mindre text">A−</button><span class="mut">${round(it.size)}</span><button class="ico" data-a="bigger" aria-label="Större text">A+</button>
          <label class="pcol">Färg <input type="color" data-f="color" value="${esc(it.color || '#ffffff')}"></label>
          <div class="seg">${[['left', 'Vänster'], ['center', 'Mitten'], ['right', 'Höger']].map(([v, l]) => `<button class="${(it.align || 'center') === v ? 'on' : ''}" data-a="align" data-v="${v}">${l}</button>`).join('')}</div>
          <button class="ico${it.bold ? ' armed' : ''}" data-a="bold" aria-label="Fet stil"><b>F</b></button>`
        : `<div class="seg"><button class="${it.fit !== 'cover' ? 'on' : ''}" data-a="fit" data-v="contain">Hela bilden</button><button class="${it.fit === 'cover' ? 'on' : ''}" data-a="fit" data-v="cover">Fyll rutan</button></div>`}
        <button class="ico" data-a="front" aria-label="Lägg längst fram">Fram</button><button class="ico" data-a="back" aria-label="Lägg längst bak">Bak</button>
        <button class="ico" data-a="center" aria-label="Centrera">Centrera</button>
        <button class="ico" data-a="rm" aria-label="Ta bort">✕ Ta bort</button></div>` : '<span class="mut">Klicka på en text eller bild för att ändra den.</span>'}</div>`
    $('tools').innerHTML = t
  }

  function drawAll() { drawThumbs(); drawStage(); drawTools() }

  // ---------- Knappar ----------
  async function addFromQuestions() {
    const src = await call('quiz_source', { p_quiz: quiz.id })
    if (!src.length) { toast('Quizet har inga frågor än'); return }
    const made = slidesFromQuiz(src)
    edit(() => { deck.slides.push(...made); cur = deck.slides.length - made.length; sel = -1 })
    toast(`${made.length} bilder skapade`)
  }

  app.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b) return
    const a = b.dataset.a, s = slide()
    if (a === 'go') { if (+b.dataset.n !== cur) { cur = +b.dataset.n; sel = -1; drawAll() } return }
    if (a === 'add') return edit(() => { deck.slides.splice(cur + 1, 0, blankSlide()); cur = deck.slides.length === 1 ? 0 : cur + 1; sel = -1 })
    if (a === 'fromq') return addFromQuestions()
    if (a === 'img') { $('fimg').click(); return }
    if (a === 'bgimg') { $('fbg').click(); return }
    if (!s) return
    if (a === 'up' || a === 'down') return edit(() => { const j = cur + (a === 'up' ? -1 : 1); [deck.slides[cur], deck.slides[j]] = [deck.slides[j], deck.slides[cur]]; cur = j })
    if (a === 'dup') return edit(() => { deck.slides.splice(cur + 1, 0, { ...structuredClone(s), id: uid() }); cur++; sel = -1 })
    if (a === 'del') {
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Säker?'; setTimeout(() => drawThumbs(), 3000); return }
      return edit(() => { deck.slides.splice(cur, 1); cur = clamp(cur, 0, Math.max(0, deck.slides.length - 1)); sel = -1 })
    }
    if (a === 'text') return edit(() => { s.items.push(textItem('Skriv här', { size: 4, bold: false, y: 40, h: 20 })); sel = s.items.length - 1 })
    if (a === 'bgoff') return edit(() => { s.bgImage = null }, 'stage')
    const it = item(); if (!it) return
    if (a === 'smaller' || a === 'bigger') return edit(() => { it.size = round(clamp((it.size || 4) * (a === 'bigger' ? 1.15 : 1 / 1.15), 1, 20)) }, 'stage')
    if (a === 'align') return edit(() => { it.align = b.dataset.v }, 'stage')
    if (a === 'bold') return edit(() => { it.bold = !it.bold }, 'stage')
    if (a === 'fit') return edit(() => { it.fit = b.dataset.v }, 'stage')
    if (a === 'front') return edit(() => { s.items.splice(sel, 1); s.items.push(it); sel = s.items.length - 1 }, 'stage')
    if (a === 'back') return edit(() => { s.items.splice(sel, 1); s.items.unshift(it); sel = 0 }, 'stage')
    if (a === 'center') return edit(() => { it.x = round((100 - it.w) / 2); it.y = round((100 - it.h) / 2) }, 'stage')
    if (a === 'rm') return edit(() => { s.items.splice(sel, 1); sel = -1 }, 'stage')
  })

  // Färgväljarna: ändra direkt medan man drar i färgen, spara en ångra-kopia när man börjar
  let colorSnap = false
  $('tools').addEventListener('input', e => {
    const f = e.target.dataset.f; if (!f) return
    if (!colorSnap) { snap(); colorSnap = true }
    if (f === 'bg') slide().bg = e.target.value
    if (f === 'color' && item()) item().color = e.target.value
    drawStage(); drawThumb(cur); changed()
  })
  $('tools').addEventListener('change', () => { colorSnap = false })

  // ---------- Ladda upp bilder ----------
  async function upload(input, asBg) {
    const file = input.files?.[0]; input.value = ''
    if (!file || !slide()) return
    $('saved').textContent = 'Laddar upp bilden…'
    try {
      const { url, ratio, kb } = await uploadImage(file, quiz.id)
      edit(() => {
        const s = slide()
        if (asBg) { s.bgImage = url; return }
        // Halva bildens bredd, men aldrig högre än 70 % av höjden. Formen behålls.
        let iw = 50, ih = iw / ratio * 16 / 9
        if (ih > 70) { ih = 70; iw = ih * ratio * 9 / 16 }
        s.items.push({ type: 'image', src: url, fit: 'contain', w: round(iw), h: round(ih), x: round((100 - iw) / 2), y: round((100 - ih) / 2) })
        sel = s.items.length - 1
      })
      toast(`Bilden är uppladdad (${kb} kB)`)
    } catch (err) { toast(nice(err)); $('saved').textContent = 'Bilden kom inte upp' }
  }
  $('fimg').addEventListener('change', e => upload(e.target, false))
  $('fbg').addEventListener('change', e => upload(e.target, true))

  // ---------- Dra, ändra storlek och skriva ----------
  const stage = $('stage')
  let drag = null
  stage.addEventListener('pointerdown', e => {
    if (editing) return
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
    const it = item(), dx = (e.clientX - drag.sx) / drag.box.width * 100, dy = (e.clientY - drag.sy) / drag.box.height * 100
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 0.4) return
    if (!drag.moved) { snap(); drag.moved = true }
    const st = drag.start
    if (drag.resize) {
      it.w = round(clamp(st.w + dx, 3, 100 - st.x))
      // Bilder behåller formen, om man inte håller ner Shift
      it.h = it.type === 'image' && !e.shiftKey ? round(clamp(st.h * it.w / st.w, 3, 100 - st.y)) : round(clamp(st.h + dy, 3, 100 - st.y))
    } else {
      let x = clamp(st.x + dx, -st.w + 3, 97), y = clamp(st.y + dy, -st.h + 3, 97)
      // Snäpp mot mitten av bilden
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

  // Dubbelklick på en text: skriv direkt i bilden
  stage.addEventListener('dblclick', e => {
    const el = e.target.closest('.st-text'); if (!el) return
    const tx = el.querySelector('.tx'), it = item()
    editing = true; snap()
    el.classList.add('writing'); el.querySelector('.hdl')?.remove()
    tx.contentEditable = 'plaintext-only'
    if (tx.contentEditable !== 'plaintext-only') tx.contentEditable = 'true'
    tx.focus()
    document.getSelection().selectAllChildren(tx)
    tx.addEventListener('blur', () => {
      editing = false
      it.text = tx.innerText.replace(/\n$/, '')
      drawStage(); drawThumb(cur); changed()
    }, { once: true })
  })

  // ---------- Tangentbordet ----------
  document.addEventListener('keydown', e => {
    if (editing) { if (e.key === 'Escape') document.activeElement.blur(); return }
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
      e.preventDefault(); cur = clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, deck.slides.length - 1); drawAll()
    }
    if (e.key === 'Escape' && sel !== -1) { sel = -1; drawStage(); drawTools() }
  })

  drawAll()
}
