// Ljudknapparna i Kör quiz: applåder, skratt, bu och vad värdarna själva lägger in.
// Knapparna är gemensamma för värdarna och alla quiz (supabase/migrations/050_ljudknappar.sql).
// Själva ljuden spelas av ljudspelaren i audio.js. En kopplad platta skickar trycket till datorn.
import { sb } from './supabase.js'
import { esc, nice, vibb } from './ui.js'
import { uid } from './slides.js'

export const MAX_BUTTONS = 12

// mixer: spelaren just nu (datorns eller plattans).  canEdit: bara värdarnas datorer.  quiet: pennan göms medan quizet pågår
export function createSoundBoard({ quizId, mixer, player, canEdit, quiet, ico, onLoad, onSaved }) {
  let list = null, open = false, html = ''   // list är null tills databasen har stöd för knapparna
  const panel = document.createElement('div'); panel.id = 'kljud'; panel.hidden = true
  panel.setAttribute('role', 'group'); panel.setAttribute('aria-label', 'Ljudknappar')

  async function load() {
    const { data, error } = await sb.rpc('sound_board', { p_quiz: quizId })
    if (error) return   // utan nät ligger knapparna kvar som de var
    const same = JSON.stringify(data) === JSON.stringify(list)
    list = data; if (!same) onLoad(list)
  }

  function draw() {
    panel.hidden = !open || !list; if (panel.hidden) return
    const p = player(), pen = canEdit && !quiet(), h = `<div class="klhead"><h3>Ljudknappar</h3>
        ${pen ? `<button class="ksec" data-lj="edit">${ico('pen')} Ändra knappar</button>` : ''}<button class="kic" data-lj="shut" aria-label="Stäng ljudknapparna">${ico('x')}</button></div>
      ${list.length ? `<div class="klgrid">${list.map(b => `<button data-lj="play" data-id="${esc(b.id)}">${esc(b.name)}</button>`).join('')}</div>`
        : `<p class="mut">Här är det tomt än. ${canEdit ? 'Tryck på Ändra knappar och välj ljud ur biblioteket.' : 'Lägg in ljud från Kör quiz på datorn.'}</p>`}<p class="warn" role="status"></p>`
    if (h !== html) { html = h; panel.innerHTML = h }
    // Bara markeringarna ändras medan ljuden spelas, så att knapparna inte ritas om under fingret
    for (const b of panel.querySelectorAll('[data-lj=play]')) {
      const s = mixer().boardState(b.dataset.id)
      b.setAttribute('aria-pressed', s === 'on'); b.disabled = !p || s === 'loading'
    }
    const say = !p ? 'Datorn är inte igång med Kör quiz, så ljuden kan inte spelas härifrån.' : mixer().blocked ? 'Datorn behöver ett klick innan den får spela ljud. Klicka en gång i Kör quiz på datorn.' : ''
    const w = panel.querySelector('.warn'); if (w.textContent !== say) w.textContent = say
  }
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-lj]'); if (!b) return
    if (b.dataset.lj === 'play') {
      vibb(); mixer().command({ cmd: 'board', id: b.dataset.id })
      if (e.detail) b.blur()   // annars trycker mellanslag på ljudet igen i stället för på den gula knappen
    }
    if (b.dataset.lj === 'shut') { open = false; onLoad(null) }
    if (b.dataset.lj === 'edit') edit()
  })

  // ---------- Ändra knappar ----------
  let dlg = null, rows = [], picking = null, files = null, find = '', msg = '', saving = Promise.resolve(), drag = null, listening = null
  const tryout = new Audio(), hush = () => { tryout.pause(); listening = null }
  tryout.addEventListener('ended', () => { listening = null; if (dlg?.open) drawEdit() })
  const say = t => { msg = t; const el = dlg.querySelector('.ljmsg'); if (el) el.textContent = t }

  async function edit() {
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.id = 'ljdlg'; document.body.append(dlg)
      dlg.addEventListener('click', onClick); dlg.addEventListener('input', onInput); dlg.addEventListener('change', onChange)
      dlg.addEventListener('close', () => { hush(); picking = null })
      dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.n != null) e.target.blur() })
      // Raden flyttas direkt i listan medan man drar. Ritas den om under draget märker webbläsaren aldrig att man släpper.
      dlg.addEventListener('dragstart', e => { drag = e.target.closest?.('[data-row]'); if (!drag) return; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', '') })
      dlg.addEventListener('dragover', e => {
        if (!drag) return
        e.preventDefault(); const r = e.target.closest?.('[data-row]'); if (!r || r === drag) return
        const box = r.getBoundingClientRect(), after = e.clientY > box.top + box.height / 2
        if ((after ? r.nextElementSibling : r.previousElementSibling) !== drag) r[after ? 'after' : 'before'](drag)
      })
      dlg.addEventListener('drop', e => { if (drag) e.preventDefault() })
      dlg.addEventListener('dragend', () => {
        if (!drag) return
        drag = null; const next = [...dlg.querySelectorAll('[data-row]')].map(li => rows[li.dataset.row]), moved = next.some((b, i) => b !== rows[i])
        rows = next; drawEdit(); if (moved) save()
      })
    }
    await saving; await load()   // den andra värden kan ha ändrat något
    rows = (list || []).map(b => ({ ...b })); picking = null; msg = ''; drawEdit(); dlg.showModal()
    if (!files) loadFiles()
  }
  async function loadFiles() {
    try { const { listMedia } = await import('./media.js'); files = (await listMedia()).files.filter(m => m.kind === 'audio') } catch { files = null; say('Biblioteket gick inte att hämta. Stäng rutan och försök igen.') }
    if (dlg.open) drawEdit()
  }
  const move = (a, b) => { if (b < 0 || b >= rows.length) return; rows.splice(b, 0, ...rows.splice(a, 1)); drawEdit() }
  const fileOf = url => files?.find(m => m.url === url)

  const hear = url => `<button class="kic" data-e="hear" data-url="${esc(url)}" aria-label="${listening === url ? 'Stoppa' : 'Lyssna'}">${ico(listening === url ? 'pause' : 'play')}</button>`
  function drawEdit() {
    const head = (t, back) => `<div class="kdh">${back ? `<button class="kic" data-e="back" aria-label="Tillbaka">${ico('l')}</button>` : ''}<h2>${t}</h2><button class="kic" data-e="shut" aria-label="Stäng rutan">${ico('x')}</button></div>`
    if (picking != null) {
      const at = dlg.querySelector('.ljfiles')?.scrollTop || 0, typing = document.activeElement?.id === 'ljfind'
      dlg.innerHTML = `${head(picking < rows.length ? `Byt ljud på ${esc(rows[picking].name)}` : 'Välj ett ljud', true)}
        <div class="ljbar"><input id="ljfind" type="search" placeholder="Sök bland ljuden" aria-label="Sök bland ljuden" value="${esc(find)}"><button class="ksec" data-e="up">${ico('up')} Ladda upp nytt</button></div>
        <input type="file" id="ljfile" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac" hidden><p class="ljmsg mut" role="status">${esc(msg)}</p><ul class="ljfiles"></ul>`
      drawFiles(); dlg.querySelector('.ljfiles').scrollTop = at
      if (typing) { const i = dlg.querySelector('#ljfind'); i.focus(); i.setSelectionRange(find.length, find.length) }
      return
    }
    dlg.innerHTML = `${head('Ändra ljudknappar')}<p class="mut">Knapparna är desamma för er båda och i alla quiz. Dra i raderna för att byta ordning.</p>
      <ol class="ljrows">${rows.map((b, i) => `<li data-row="${i}" draggable="true"><span class="ljgrip" aria-hidden="true">⠿</span>
        <input data-n="${i}" maxlength="30" value="${esc(b.name)}" aria-label="Namn på knapp ${i + 1}">
        <button class="ksec ljfile" data-e="swap" data-i="${i}" aria-label="Byt ljud på ${esc(b.name)}">${esc(fileOf(b.url)?.name || 'Byt ljud')}</button>${hear(b.url)}
        <button class="kic" data-e="mv" data-i="${i}" data-d="-1" aria-label="Flytta upp ${esc(b.name)}" ${i ? '' : 'disabled'}>${ico('up')}</button><button class="kic" data-e="mv" data-i="${i}" data-d="1" aria-label="Flytta ner ${esc(b.name)}" ${i < rows.length - 1 ? '' : 'disabled'}>${ico('down')}</button>
        <button class="kic" data-e="del" data-i="${i}" aria-label="Ta bort knappen ${esc(b.name)}">${ico('x')}</button></li>`).join('')}</ol>
      ${rows.length < MAX_BUTTONS ? '<button class="ksec" data-e="add">+ Lägg till en knapp</button>' : `<p class="mut">Det får plats högst ${MAX_BUTTONS} knappar. Ta bort en för att lägga till en ny.</p>`}
      <p class="ljmsg mut" role="status">${esc(msg)}</p>`
    for (const i of dlg.querySelectorAll('[data-n]')) for (const ev of ['mousedown', 'focus']) i.addEventListener(ev, () => { i.closest('li').draggable = false })   // annars går det inte att markera text
    for (const i of dlg.querySelectorAll('[data-n]')) i.addEventListener('blur', () => { i.closest('li').draggable = true })
  }
  function drawFiles() {
    const w = find.toLowerCase().trim(), l = (files || []).filter(m => m.name.toLowerCase().includes(w))
    dlg.querySelector('.ljfiles').innerHTML = !files ? '<li class="mut">Hämtar biblioteket…</li>' : l.map(m => `<li>${hear(m.url)}<button class="ksec" data-e="pick" data-url="${esc(m.url)}">${esc(m.name || 'Ljud utan namn')}</button></li>`).join('')
      || `<li class="mut">${w ? 'Inget ljud passar in på sökningen.' : 'Det finns inga ljud i biblioteket än. Ladda upp ett.'}</li>`
  }
  // Sparar i tur och ordning, så att en långsam ändring aldrig skriver över en nyare
  function save() {
    const now = rows.map(({ id, name, url }) => ({ id, name, url }))
    say('Sparar…')
    saving = saving.then(async () => {
      const { error } = await sb.rpc('sound_board_save', { p_list: now })
      if (error) return say(`Det gick inte att spara: ${nice(error)}`)
      list = now; onLoad(list); onSaved(); say('Sparat')
    }).catch(() => say('Det gick inte att spara. Kolla nätet och ändra något igen.'))
  }
  function choose(m) {
    const name = (m.name || 'Ljud').slice(0, 30)
    if (picking < rows.length) rows[picking].url = m.url; else rows.push({ id: uid(), name, url: m.url })
    const made = picking; hush(); picking = null; save(); drawEdit()
    const i = dlg.querySelector(`[data-n="${made}"]`); i?.focus(); i?.select()
  }
  function onClick(e) {
    if (e.target === dlg) return dlg.close()
    const b = e.target.closest('[data-e]'); if (!b) return
    const a = b.dataset.e, i = +b.dataset.i
    if (a === 'shut') dlg.close()
    if (a === 'back') { hush(); picking = null; msg = ''; drawEdit() }
    if (a === 'add' || a === 'swap') { hush(); picking = a === 'add' ? rows.length : i; find = ''; msg = ''; drawEdit(); dlg.querySelector('#ljfind').focus() }
    if (a === 'mv') { move(i, i + +b.dataset.d); save(); dlg.querySelector(`[data-e=mv][data-i="${i + +b.dataset.d}"][data-d="${b.dataset.d}"]`)?.focus() }
    if (a === 'del') { rows.splice(i, 1); hush(); drawEdit(); save() }
    if (a === 'up') dlg.querySelector('#ljfile').click()
    if (a === 'pick') { const m = fileOf(b.dataset.url); if (m) choose(m) }
    if (a === 'hear') {
      const url = b.dataset.url
      if (listening === url) hush(); else { listening = url; tryout.src = url; tryout.volume = mixer().volume ?? 1; tryout.play().catch(err => { if (err.name !== 'AbortError') { hush(); say('Ljudet gick inte att spela.') } }) }
      drawEdit()
    }
  }
  function onInput(e) { if (e.target.id === 'ljfind') { find = e.target.value; drawFiles() } }
  async function onChange(e) {
    if (e.target.dataset.n != null) {
      const b = rows[+e.target.dataset.n], v = e.target.value.trim()
      if (v) { b.name = v; save() } else e.target.value = b.name   // en knapp utan namn går inte att hitta
    }
    if (e.target.id === 'ljfile' && e.target.files[0]) {
      const at = picking
      try {
        const { uploadMedia, kindOfFile } = await import('./media.js')
        if (kindOfFile(e.target.files[0]) !== 'audio') return say('Det där är ingen ljudfil')
        const m = await uploadMedia(e.target.files[0], quizId, { onStep: say })
        files = [m, ...(files || []).filter(x => x.url !== m.url)]
        if (dlg.open && picking === at) choose(m); else say(`${m.name} ligger i biblioteket.`)
      } catch (err) { say(nice(err)) }
    }
  }

  return {
    panel, load, draw, edit,
    get list() { return list || [] }, get ready() { return !!list }, get open() { return open && !!list },
    set open(v) { open = v }
  }
}
