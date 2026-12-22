// Mediebiblioteket i redigeraren: en ruta med alla bilder, ljud och videor som laddats upp, i alla quiz.
// Klicka på en fil för att använda den, eller ladda upp en ny. Filerna sköts i src/media.js.
import { esc, nice } from './ui.js'
import { ic, ib } from './icons.js'
import { listMedia, renameMedia, deleteMedia, MAX_MB, QUOTA } from './media.js'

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
  const player = new Audio()
  const stop = () => { player.pause(); playing = null }
  const $ = q => dlg.querySelector(q)

  // tab: fliken som visas först.  only: 'image' om bara bilder går att använda, då visas inga flikar.
  function open(t, { title = 'Biblioteket', tab: first = 'all', only: o = null } = {}) {
    target = t; only = o; tab = o || first; find = ''; idle = false; editId = askId = null; msg = ''; failed = false
    dlg.innerHTML = `<div class="ro"><h2>${esc(title)}</h2><span class="grow"></span>
        <button class="go" data-m="upload">${ic('up')} Ladda upp från datorn</button>${ib('x', 'x', 'Stäng', { attr: 'data-m="close"' })}</div>
      <div class="mlbar"><div class="seg" id="mltabs"></div>
        <input id="mlfind" type="search" placeholder="Sök på namn eller quiz" aria-label="Sök i biblioteket">
        <label class="chk"><input type="checkbox" id="mlidle"> Används inte</label></div>
      <div id="mllink"></div><p class="mlmsg" id="mlmsg" role="status"></p>
      <div class="mlgrid" id="mlgrid"></div><p class="mut mlfoot" id="mlfoot"></p>
      <input type="file" id="mlfile" ${o ? '' : 'multiple'} hidden>`
    draw(); if (!dlg.open) dlg.showModal()
    $('#mlfind').focus()
    load()
  }
  async function load() {
    try { await before(); ({ files, used } = await listMedia()); failed = false } catch { failed = true }
    if (dlg.open) draw()
  }

  const shown = () => {
    const w = find.toLowerCase().split(/\s+/).filter(Boolean)
    return (files || []).filter(m => (tab === 'all' || m.kind === tab) && (!idle || !m.uses.length)
      && w.every(x => `${titleOf(m)} ${m.uses.map(u => u.title).join(' ')}`.toLowerCase().includes(x)))
  }
  function card(m) {
    const name = titleOf(m), pic = m.thumb || (m.kind === 'video' ? m.poster : m.kind === 'image' ? m.url : ''), on = playing === m.id
    const face = m.kind === 'audio' ? `<span class="mlnote">${ic('sound')}</span>` : `${pic ? `<img src="${esc(pic)}" loading="lazy" alt="">` : ''}${m.kind === 'video' ? `<span class="mlplay">${ic('play')}</span>` : ''}`
    const foot = askId === m.id ? `<div class="mlask"><span>Ta bort för alltid?</span><button class="sec small" data-m="no">Nej</button><button class="small bad" data-m="really">Ta bort</button></div>`
      : editId === m.id ? `<input class="mlname" value="${esc(m.name)}" maxlength="120" aria-label="Filens namn">`
      : `<div class="mlt"><b title="${esc(name)}">${esc(name)}</b>${ib('x', 'text', 'Byt namn', { attr: 'data-m="rename"' })}${ib('x', 'trash', 'Ta bort', { attr: 'data-m="del"' })}</div>`
    return `<div class="mlcard" data-id="${m.id}"><div class="mlface"><button class="mlpick" data-m="pick" aria-label="Använd ${esc(name)}">${face}</button>
        ${m.kind === 'audio' ? `<button class="mllisten" data-m="listen" aria-label="${on ? 'Stoppa' : 'Lyssna på'} ${esc(name)}">${on ? '■ Stoppa' : '▶ Lyssna'}</button>` : ''}</div>
      ${foot}<small>${size(m.size)} · ${m.uses.length ? esc(usesText(m.uses)) : 'Används inte'}</small></div>`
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
    const list = shown(), g = $('#mlgrid')
    g.innerHTML = failed ? '<p class="mut">Biblioteket gick inte att hämta. Du kan ändå ladda upp från datorn. <button class="link" data-m="retry">Försök igen</button></p>'
      : !files ? '<p class="mut">Hämtar biblioteket…</p>'
      : list.map(card).join('') || `<p class="mut">${find || idle ? 'Ingen fil passar in på sökningen.' : 'Här är det tomt än. Ladda upp en fil, eller dra in den hit.'}</p>`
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
  function send(list) { list = [...list]; if (!list.length) return; dlg.close(); onFiles(only ? list.slice(0, 1) : list, target) }
  function link() { if (onLink($('#mlurl').value, target)) dlg.close(); else say('Det där ser inte ut som en länk till YouTube eller Vimeo.') }

  dlg.addEventListener('click', e => {
    if (e.target === dlg) return dlg.close()
    const b = e.target.closest('[data-m]'); if (!b) return
    const a = b.dataset.m, m = files?.find(x => x.id === b.closest('[data-id]')?.dataset.id)
    if (a === 'close') return dlg.close()
    if (a === 'upload') return $('#mlfile').click()
    if (a === 'tab') { tab = b.dataset.v; stop(); return draw() }
    if (a === 'link') return link()
    if (a === 'retry') { files = null; failed = false; draw(); return load() }
    if (a === 'no') { askId = null; return drawGrid() }
    if (!m) return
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
  dlg.addEventListener('change', e => { if (e.target.id === 'mlfile') send(e.target.files) })
  dlg.addEventListener('focusout', e => { if (e.target.matches('.mlname') && editId) saveName(files.find(x => x.id === editId), e.target.value) })
  dlg.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('.mlname')) e.target.blur()
    if (e.key === 'Enter' && e.target.id === 'mlurl') link()
    if (e.key === 'Escape' && (editId || askId)) { e.preventDefault(); editId = askId = null; drawGrid() }   // stäng bara det man höll på med
  })
  dlg.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); dlg.classList.add('dropping') } })
  dlg.addEventListener('dragleave', e => { if (!dlg.contains(e.relatedTarget)) dlg.classList.remove('dropping') })
  dlg.addEventListener('drop', e => { e.preventDefault(); dlg.classList.remove('dropping'); send(e.dataTransfer.files) })
  dlg.addEventListener('paste', e => { if (e.clipboardData.files.length) { e.preventDefault(); send(e.clipboardData.files) } })
  dlg.addEventListener('close', () => { stop(); dlg.classList.remove('dropping') })
  player.addEventListener('ended', () => { stop(); if (dlg.open) drawGrid() })
  return { open, get isOpen() { return dlg.open } }
}
