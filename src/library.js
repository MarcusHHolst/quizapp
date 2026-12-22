// Mediebiblioteket i redigeraren: en ruta med alla bilder, ljud och videor som laddats upp, i alla quiz.
// Klicka på en fil för att använda den, eller ladda upp en ny. Filerna sköts i src/media.js.
// Filerna kan sorteras i mappar: dra dem till en mapp, eller bocka för dem och välj mapp i listan.
import { esc, nice } from './ui.js'
import { ic, ib } from './icons.js'
import { listMedia, renameMedia, deleteMedia, saveFolder, deleteFolder, moveMedia, MAX_MB, QUOTA } from './media.js'

const TABS = [['all', 'Alla'], ['image', 'Bilder'], ['audio', 'Ljud'], ['video', 'Video']]
const ACCEPT = { image: 'image/*', audio: 'audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac', video: 'video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov' }
const TIPS = {
  audio: 'Ljud spelas från Kör quiz på datorn, aldrig i mobilerna.',
  video: 'MP4 fungerar bäst.'
}
const size = b => !b ? '0 MB' : b < 1024 ** 2 ? `${Math.max(1, Math.round(b / 1024))} kB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0).replace('.', ',')} MB` : `${(b / 1024 ** 3).toFixed(2).replace('.', ',')} GB`

// Var filen används, t.ex. "Januariquiz, slajd 4 och 7"
const and = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} och ${a.at(-1)}`
export function usesText(uses) {
  const by = new Map()
  for (const u of uses) { if (!by.has(u.quiz)) by.set(u.quiz, { title: u.title, nr: [] }); if (u.nr) by.get(u.quiz).nr.push(u.nr) }
  return [...by.values()].map(({ title, nr }) => title + (nr.length ? `, slajd ${and(nr)}` : '')).join(' · ')
}
const titleOf = m => m.name || `${{ image: 'Bild', audio: 'Ljud', video: 'Video' }[m.kind]}${m.uses[0] ? ` från ${m.uses[0].title}` : ' utan namn'}`

// dlg: rutan att rita i.  before: spara det sista innan listan hämtas, så att "används i" stämmer.
// onPick(fil, mål), onFiles(filer, mål) och onLink(text, mål) → false om länken inte gick att använda
export function createLibrary({ dlg, before, onPick, onFiles, onLink }) {
  let files = null, used = 0, failed = false, target = null, tab = 'all', only = null, find = '', idle = false, editId = null, askId = null, msg = '', playing = null
  // Mappar. folders är null tills databasen har stöd för dem.  cur: den öppna mappen.  sel: förbockade filer.  drag: det som dras just nu
  let folders = null, cur = null, sel = new Set(), drag = null
  const folder = id => folders?.find(f => f.id === id), inside = id => (folders || []).filter(f => f.parent === id).sort((a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true }))
  const pathOf = id => { const p = []; for (let f = folder(id); f && !p.includes(f); f = folder(f.parent)) p.unshift(f); return p }
  const pathText = id => pathOf(id).map(f => f.name).join(' › ')
  const where = id => folder(id)?.name || 'Alla filer'
  const searching = () => !!find.trim() || idle   // då visas träffar från alla mappar
  const player = new Audio()
  const stop = () => { player.pause(); playing = null }
  const $ = q => dlg.querySelector(q)

  // tab: fliken som visas först.  only: 'image' om bara bilder går att använda, då visas inga flikar.
  function open(t, { title = 'Biblioteket', tab: first = 'all', only: o = null } = {}) {
    target = t; only = o; tab = o || first; find = ''; idle = false; editId = askId = null; msg = ''; failed = false; sel.clear()
    dlg.innerHTML = `<div class="ro"><h2>${esc(title)}</h2><span class="grow"></span>
        <button class="go" data-m="upload">${ic('up')} Ladda upp från datorn</button>${ib('x', 'x', 'Stäng', { attr: 'data-m="close"' })}</div>
      <div class="mlbar"><div class="seg" id="mltabs"></div>
        <input id="mlfind" type="search" placeholder="Sök på namn eller quiz" aria-label="Sök i biblioteket">
        <label class="chk"><input type="checkbox" id="mlidle"> Används inte</label></div>
      <div class="mlpath" id="mlpath"></div><div id="mllink"></div><p class="mlmsg" id="mlmsg" role="status"></p>
      <div class="mlgrid" id="mlgrid"></div><p class="mut mlfoot" id="mlfoot"></p>
      <input type="file" id="mlfile" ${o ? '' : 'multiple'} hidden>`
    draw(); if (!dlg.open) dlg.showModal()
    $('#mlfind').focus()
    load()
  }
  async function load() {
    try { await before(); ({ files, used, folders } = await listMedia()); failed = false; if (!folder(cur)) cur = null } catch { failed = true }
    if (dlg.open) draw()
  }

  const shown = () => {
    const w = find.toLowerCase().split(/\s+/).filter(Boolean)
    return (files || []).filter(m => (tab === 'all' || m.kind === tab) && (!idle || !m.uses.length) && (!folders || searching() || (folder(m.folder)?.id || null) === cur)
      && w.every(x => `${titleOf(m)} ${pathText(m.folder)} ${m.uses.map(u => u.title).join(' ')}`.toLowerCase().includes(x)))
  }
  // Mapparna som visas först: de i den öppna mappen, eller de som passar sökningen
  const shownFolders = () => {
    if (!folders || idle) return []
    const w = find.toLowerCase().trim()
    return w ? folders.filter(f => f.name.toLowerCase().includes(w)) : inside(cur)
  }
  const countIn = id => files.filter(m => (tab === 'all' || m.kind === tab) && pathOf(m.folder).some(f => f.id === id)).length
  function folderCard(f) {
    const n = f.id === 'ny' ? 0 : countIn(f.id), up = f.parent && find ? pathText(f.parent) : ''
    const foot = askId === f.id ? `<div class="mlask"><span>Ta bort mappen? Det som ligger i den flyttas till ${esc(where(f.parent))}.</span><button class="sec small" data-m="no">Nej</button><button class="small bad" data-m="frm">Ta bort</button></div>`
      : editId === f.id ? `<input class="mlname" value="${esc(f.name)}" maxlength="60" placeholder="Mappens namn" aria-label="Mappens namn">`
      : `<div class="mlt"><b title="${esc(f.name)}">${esc(f.name)}</b>${ib('x', 'text', 'Byt namn på mappen', { attr: 'data-m="rename"' })}${ib('x', 'trash', 'Ta bort mappen', { attr: 'data-m="del"' })}</div>`
    return `<div class="mlcard mlfold" data-fid="${f.id}" data-to="${f.id}" draggable="${editId !== f.id}"><div class="mlface"><button class="mlpick" data-m="go" aria-label="Öppna mappen ${esc(f.name)}">${ic('folder')}</button></div>
      ${foot}<small>${n === 1 ? '1 fil' : `${n} filer`}${up ? ` · i ${esc(up)}` : ''}</small></div>`
  }
  // Raden ovanför filerna: var man är, eller vad som är förbockat
  function drawPath() {
    const el = $('#mlpath'); el.hidden = !folders; if (!folders) return
    if (sel.size) {
      const opts = (id, depth) => inside(id).map(f => `<option value="${f.id}">${'\u2003'.repeat(depth)}${esc(f.name)}</option>${opts(f.id, depth + 1)}`).join('')
      el.innerHTML = `<b>${sel.size === 1 ? '1 fil vald' : `${sel.size} filer valda`}</b><select id="mlto" aria-label="Flytta till mapp"><option value="?" selected disabled>Flytta till…</option><option value="">Alla filer (ingen mapp)</option>${opts(null, 1)}</select>
        <button class="sec small" data-m="none">Avmarkera</button>`
      return
    }
    const p = searching() ? [] : pathOf(cur)
    el.innerHTML = `<nav aria-label="Mapp">${searching() ? '<b>Träffar i alla mappar</b>' : [{ id: '', name: 'Alla filer' }, ...p].map((f, i) => i === p.length ? `<b data-to="${f.id}">${esc(f.name)}</b>` : `<button data-m="go" data-fid="${f.id}" data-to="${f.id}">${esc(f.name)}</button><i aria-hidden="true">›</i>`).join('')}</nav>
      ${searching() ? '' : `<button class="sec small" data-m="newf">${ic('folder')} Ny mapp</button>`}`
  }
  const goTo = id => { cur = id || null; find = ''; idle = false; $('#mlfind').value = ''; $('#mlidle').checked = false; editId = askId = null; sel.clear(); say(''); drawGrid(); $('#mlgrid').scrollTop = 0 }
  async function move(ids, fids, to) {
    ids = ids.filter(id => (files.find(m => m.id === id)?.folder || null) !== to)
    fids = fids.filter(id => (folder(id)?.parent || null) !== to)
    sel.clear()
    if (fids.some(id => pathOf(to).some(f => f.id === id))) { say('En mapp kan inte ligga i sig själv.'); return drawGrid() }
    if (!ids.length && !fids.length) return drawGrid()
    files.forEach(m => { if (ids.includes(m.id)) m.folder = to }); fids.forEach(id => { folder(id).parent = to })
    say(`${ids.length ? (ids.length === 1 ? titleOf(files.find(m => m.id === ids[0])) : `${ids.length} filer`) : `Mappen ${folder(fids[0]).name}`} ligger nu i ${where(to)}.`)
    drawGrid()
    try { await moveMedia(ids, fids, to) } catch (e) { say(nice(e)); load() }
  }
  async function saveFolderName(id, v) {
    editId = null; v = v.trim(); const f = folder(id), old = f?.name
    if (id === 'ny') {
      folders = folders.filter(x => x !== f)
      if (v) try { folders.push(await saveFolder(null, v, f.parent)) } catch (e) { say(nice(e)) }
    } else if (v && v !== old) { f.name = v; saveFolder(id, v).catch(e => { f.name = old; say(nice(e)); drawGrid() }) }
    if (dlg.open) drawGrid()
  }
  async function removeFolder(f) {
    askId = null
    try { await deleteFolder(f.id) } catch (e) { say(nice(e)); return load() }
    files.forEach(m => { if (m.folder === f.id) m.folder = f.parent }); folders.forEach(x => { if (x.parent === f.id) x.parent = f.parent })
    folders = folders.filter(x => x !== f); say(`Mappen ${f.name} är borttagen. Filerna finns kvar.`); drawGrid()
  }
  function card(m) {
    const name = titleOf(m), pic = m.thumb || (m.kind === 'video' ? m.poster : m.kind === 'image' ? m.url : ''), on = playing === m.id
    const face = m.kind === 'audio' ? `<span class="mlnote">${ic('sound')}</span>` : `${pic ? `<img src="${esc(pic)}" loading="lazy" draggable="false" alt="">` : ''}${m.kind === 'video' ? `<span class="mlplay">${ic('play')}</span>` : ''}`
    const foot = askId === m.id ? `<div class="mlask"><span>Ta bort för alltid?</span><button class="sec small" data-m="no">Nej</button><button class="small bad" data-m="really">Ta bort</button></div>`
      : editId === m.id ? `<input class="mlname" value="${esc(m.name)}" maxlength="120" aria-label="Filens namn">`
      : `<div class="mlt"><b title="${esc(name)}">${esc(name)}</b>${ib('x', 'text', 'Byt namn', { attr: 'data-m="rename"' })}${ib('x', 'trash', 'Ta bort', { attr: 'data-m="del"' })}</div>`
    const at = searching() && pathText(m.folder)
    return `<div class="mlcard${sel.has(m.id) ? ' on' : ''}" data-id="${m.id}" draggable="${!!folders && editId !== m.id}"><div class="mlface">${folders ? `<label class="mlsel"><input type="checkbox" ${sel.has(m.id) ? 'checked' : ''} aria-label="Markera ${esc(name)}"></label>` : ''}<button class="mlpick" data-m="pick" aria-label="Använd ${esc(name)}">${face}</button>
        ${m.kind === 'audio' ? `<button class="mllisten" data-m="listen" aria-label="${on ? 'Stoppa' : 'Lyssna på'} ${esc(name)}">${on ? '■ Stoppa' : '▶ Lyssna'}</button>` : ''}</div>
      ${foot}<small>${size(m.size)} · ${m.uses.length ? esc(usesText(m.uses)) : 'Används inte'}${at ? ` · i ${esc(at)}` : ''}</small></div>`
  }
  function draw() {
    $('#mltabs').hidden = !!only
    $('#mltabs').innerHTML = TABS.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-m="tab" data-v="${k}" aria-pressed="${tab === k}">${l}</button>`).join('')
    // Länkfältet ritas bara när fliken byts, så att det man skrivit får stå kvar
    const link = tab === 'video' && !only, box = $('#mllink')
    if (link !== !!box.firstElementChild) box.innerHTML = link ? `<div class="mllink"><input id="mlurl" placeholder="…eller klistra in en YouTube- eller Vimeo-länk" aria-label="Länk till YouTube eller Vimeo"><button class="sec small" data-m="link">Lägg till länken</button></div>
      <p class="mut">YouTube kan visa reklam. Egna filer gör aldrig det.</p>` : ''
    $('#mlfile').accept = tab === 'all' ? Object.values(ACCEPT).join(',') : ACCEPT[tab]
    $('#mlmsg').textContent = msg
    drawGrid()
  }
  function drawGrid() {
    const list = shown(), fs = files ? shownFolders() : [], g = $('#mlgrid')
    drawPath(); g.classList.toggle('picking', sel.size > 0)
    g.innerHTML = failed ? '<p class="mut">Biblioteket gick inte att hämta. Du kan ändå ladda upp från datorn. <button class="link" data-m="retry">Försök igen</button></p>'
      : !files ? '<p class="mut">Hämtar biblioteket…</p>'
      : [...fs.map(folderCard), ...list.map(card)].join('') || `<p class="mut">${find || idle ? 'Ingen fil passar in på sökningen.' : cur ? 'Mappen är tom. Dra hit filer, eller ladda upp nya så hamnar de här.' : 'Här är det tomt än. Ladda upp en fil, eller dra in den hit.'}</p>`
    const big = tab === 'all' ? `Högst ${MAX_MB.image} MB per bild, ${MAX_MB.audio} MB per ljud och ${MAX_MB.video} MB per video.` : `Högst ${MAX_MB[tab]} MB per fil. ${TIPS[tab] || ''}`
    // Bilderna ligger hos Supabase, nya ljud och videor hos Cloudflare. Båda är gratis upp till sin gräns.
    const r2 = (files || []).filter(m => m.store === 'r2').reduce((s, m) => s + Number(m.size), 0)
    const room = (label, n, max, txt) => `${label}: ${size(n)} av ${txt} används${n > 0.8 * max ? ', snart fullt' : ''}. `
    $('#mlfoot').textContent = `${files ? `${tab === 'image' ? '' : room('Ljud och video', r2, QUOTA.r2, '9 GB')}${tab === 'all' || tab === 'image' ? room('Bilder och äldre filer', used, QUOTA.supabase, '1 GB') : ''}` : ''}${big}`
  }
  const say = t => { msg = t; $('#mlmsg').textContent = t }

  async function remove(m) {
    askId = null; if (playing === m.id) stop()
    try { await deleteMedia(m); files = files.filter(x => x !== m); if (m.store !== 'r2') used -= m.size; say(`${titleOf(m)} är borttagen.`) }
    catch (e) { say(nice(e)); return load() }
    drawGrid()
  }
  async function saveName(m, v) {
    editId = null; v = v.trim()
    if (v && v !== m.name) { const old = m.name; m.name = v; renameMedia(m.id, v).catch(e => { m.name = old; say(nice(e)); drawGrid() }) }
    drawGrid()
  }
  function send(list) { list = [...list]; if (!list.length) return; dlg.close(); onFiles(only ? list.slice(0, 1) : list, { ...target, folder: searching() ? null : cur }) }
  function link() { if (onLink($('#mlurl').value, target)) dlg.close(); else say('Det där ser inte ut som en länk till YouTube eller Vimeo.') }

  dlg.addEventListener('click', e => {
    if (e.target === dlg) return dlg.close()
    const b = e.target.closest('[data-m]'); if (!b) return
    const a = b.dataset.m, m = files?.find(x => x.id === b.closest('[data-id]')?.dataset.id), f = folder(b.closest('[data-fid]')?.dataset.fid)
    if (a === 'close') return dlg.close()
    if (a === 'upload') return $('#mlfile').click()
    if (a === 'tab') { tab = b.dataset.v; stop(); return draw() }
    if (a === 'link') return link()
    if (a === 'retry') { files = null; failed = false; draw(); return load() }
    if (a === 'no') { askId = null; return drawGrid() }
    if (a === 'none') { sel.clear(); return drawGrid() }
    if (a === 'go') return goTo(f?.id === 'ny' ? null : f?.id)
    if (a === 'newf') { if (folder('ny')) return; folders.push({ id: 'ny', parent: cur, name: '' }); editId = 'ny'; askId = null; drawGrid(); return $('.mlname').focus() }
    if (f && a === 'rename') { editId = f.id; askId = null; drawGrid(); const i = $('.mlname'); i.focus(); return i.select() }
    if (f && a === 'del') { say(''); askId = f.id; editId = null; drawGrid(); return $('[data-m=no]')?.focus() }
    if (f && a === 'frm') return removeFolder(f)
    if (!m) return
    if (a === 'pick' && sel.size) { if (!sel.delete(m.id)) sel.add(m.id); return drawGrid() }   // medan man väljer filer bockar ett klick för dem
    if (a === 'pick') { dlg.close(); return onPick(m, target) }
    if (a === 'listen') { if (playing === m.id) stop(); else { player.src = m.url; playing = m.id; player.play().catch(() => { stop(); say('Ljudet gick inte att spela.'); drawGrid() }) } return drawGrid() }
    if (a === 'rename') { editId = m.id; askId = null; drawGrid(); const i = $('.mlname'); i.focus(); i.select(); return }
    if (a === 'del') {
      if (m.uses.length) return say(`${titleOf(m)} finns i ${usesText(m.uses)}. Ta bort den därifrån först.`)
      say(''); askId = m.id; editId = null; drawGrid(); $('[data-m=no]')?.focus(); return
    }
    if (a === 'really') return remove(m)
  })
  dlg.addEventListener('input', e => { if (e.target.id === 'mlfind') { find = e.target.value; drawGrid() } if (e.target.id === 'mlidle') { idle = e.target.checked; drawGrid() } })
  dlg.addEventListener('change', e => { if (e.target.id === 'mlfile') send(e.target.files)
    if (e.target.id === 'mlto') move([...sel], [], e.target.value || null)
    const m = e.target.closest('.mlsel') && e.target.closest('[data-id]').dataset.id
    if (m) { if (!sel.delete(m)) sel.add(m); drawGrid(); $(`[data-id="${m}"] .mlsel input`)?.focus() }
  })
  // Dra filer och mappar till en mapp, eller till sökvägen högst upp
  dlg.addEventListener('dragstart', e => {
    const c = e.target.closest?.('.mlcard'); if (!c || !folders) return
    const { id, fid } = c.dataset
    drag = fid ? { ids: [], fids: [fid] } : { ids: sel.has(id) ? [...sel] : [id], fids: [] }
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); dlg.classList.add('moving')
  })
  const dragDone = () => { drag = null; lit(null); dlg.classList.remove('moving') }   // körs även vid drop, för då ritas kortet om och dragend uteblir
  const lit = el => dlg.querySelectorAll('.over').forEach(x => { if (x !== el) x.classList.remove('over') })
  dlg.addEventListener('dragover', e => {
    if (!drag) return
    const to = e.target.closest?.('[data-to]'), no = !to || drag.fids.includes(to.dataset.to)
    lit(no ? null : to); if (no) return
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'; to.classList.add('over')
  })
  dlg.addEventListener('drop', e => {
    const to = drag && e.target.closest?.('[data-to]'); if (!to) return
    e.preventDefault(); const d = drag; dragDone(); move(d.ids, d.fids, to.dataset.to || null)
  })
  dlg.addEventListener('dragend', dragDone)
  dlg.addEventListener('focusout', e => { if (e.target.matches('.mlname') && editId) { if (folder(editId)) saveFolderName(editId, e.target.value); else saveName(files.find(x => x.id === editId), e.target.value) } })
  dlg.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('.mlname')) e.target.blur()
    if (e.key === 'Enter' && e.target.id === 'mlurl') link()
    if (e.key === 'Escape' && (editId || askId)) { e.preventDefault(); if (editId === 'ny') folders = folders.filter(f => f.id !== 'ny'); editId = askId = null; drawGrid() }
    else if (e.key === 'Escape' && sel.size) { e.preventDefault(); sel.clear(); drawGrid() }   // stäng bara det man höll på med
  })
  dlg.addEventListener('dragover', e => { if (!drag && e.dataTransfer.types.includes('Files')) { e.preventDefault(); dlg.classList.add('dropping') } })
  dlg.addEventListener('dragleave', e => { if (!dlg.contains(e.relatedTarget)) dlg.classList.remove('dropping') })
  dlg.addEventListener('drop', e => { e.preventDefault(); if (drag) return; dlg.classList.remove('dropping'); send(e.dataTransfer.files) })
  dlg.addEventListener('paste', e => { if (e.clipboardData.files.length) { e.preventDefault(); send(e.clipboardData.files) } })
  dlg.addEventListener('close', () => { stop(); dlg.classList.remove('dropping') })
  player.addEventListener('ended', () => { stop(); if (dlg.open) drawGrid() })
  return { open, get isOpen() { return dlg.open } }
}
