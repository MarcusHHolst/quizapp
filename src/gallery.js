// Mina quiz: alla quiz, sorterade i mappar. Härifrån skapar, bygger och kör man quizen.
// Överst ligger nästa quiz. Mapparna till vänster fungerar som i mediebiblioteket: högerklicka, färglägg
// och dra och släpp (delad kod i src/folders.js). Allt i högerklicksmenyn finns också under de tre prickarna.
import { sb } from './supabase.js'
import { esc, call, toast, nice } from './ui.js'
import { slideHTML, quizFromDeck } from './slides.js'
import { issues } from './editor.js'
import { pastLine } from './deckops.js'
import { ic, ib, tooltips } from './icons.js'
import { backup, listCopies, getCopy, restoreCopy, listTrash, restoreTrash } from './backup.js'
import { EXT, lookInto, saveQuiz, openQuiz, uploadQuiz } from './quizfile.js'
import { tint, folderTree, createMenu, row, colorRow, moveRows } from './folders.js'
import './redigera.css'
import './galleri.css'

const SORTS = { next: 'Kommande först', new: 'Nyast datum först', old: 'Äldst datum först', name: 'Namn A–Ö' }
const OUT = 'Ingen mapp'

// Datumet i dag som åååå-mm-dd. En quizkväll räknas till klockan sex morgonen efter.
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const today = () => ymd(new Date(Date.now() - 6 * 3600e3))
const daysTo = date => Math.round((new Date(`${date}T12:00`) - new Date(`${ymd(new Date())}T12:00`)) / 864e5)
const inDays = n => n <= 0 ? 'i kväll' : n === 1 ? 'i morgon' : `om ${n} dagar`
const longDate = date => new Date(`${date}T12:00`).toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' })
const shortDate = date => new Date(`${date}T12:00`).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short', year: 'numeric' })

const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data }

export async function galleryView(app, user) {
  document.body.classList.add('pres', 'gal')
  let quizzes = null, decks = {}, live = new Set(), started = new Set(), failed = false, ready = null
  // folders är null tills databasen har stöd för mappar.  home: mappen varje quiz ligger i.  cur: den öppna mappen.  drag: det som dras just nu
  let folders = null, home = {}, cur = sessionStorage.getItem('mina-quiz-mapp') || null, editId = null, find = '', drag = null
  let sort = SORTS[localStorage.getItem('mina-quiz-ordning')] ? localStorage.getItem('mina-quiz-ordning') : 'next'
  const tree = folderTree(() => folders), { folder, inside, pathOf, pathText } = tree
  const quiz = id => quizzes?.find(z => z.id === id)
  const homeOf = id => folder(home[id])?.id || null
  const isTest = z => z.join_code === 'test'
  const past = z => !!z.quiz_date && z.quiz_date < today()
  const url = (z, more = '') => `/?vard&quiz=${encodeURIComponent(z.join_code)}${more}`

  app.innerHTML = `
    <div class="etop"><a class="logo" href="/?vard" aria-label="Quizahoy, Mina quiz"><img src="/favicon.svg" alt="" width="24" height="24"><b>Quiz<span>ahoy</span></b></a><span class="grow"></span>
      <span class="gmail">${esc(user.email)}</span><button id="out">Logga ut</button>
      <a class="erun" href="/?vard&quiz=${encodeURIComponent(localStorage.getItem('senaste-quiz') || 'test')}" title="Till quizet du körde senast">Kör quiz</a></div>
    <div class="gwork">
      <aside class="gside" id="gside" aria-label="Mappar" hidden></aside>
      <section class="gmain" id="gmain">
        <div class="ghead"><div class="gtitle" id="gtitle"></div>
          <input id="gfind" type="search" placeholder="Sök quiz" aria-label="Sök quiz">
          <select id="gsort" aria-label="Ordning">${Object.entries(SORTS).map(([k, l]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <button class="gnew" data-g="new">${ic('plus')} Nytt quiz</button></div>
        <div id="glist"></div>
      </section>
    </div>
    <dialog class="edlg gdlg" id="gdlg"></dialog>`
  const $ = id => document.getElementById(id), dlg = $('gdlg')
  tooltips()
  $('out').onclick = async () => { await sb.auth.signOut(); location.reload() }

  // ---------- Hämta ----------
  async function load() {
    try {
      const [q, p, r, f] = await Promise.all([
        sb.from('quizzes').select('id, title, quiz_date, join_code, created_at').order('created_at', { ascending: false }),
        sb.rpc('quiz_gallery'), sb.from('rounds').select('quiz_id, status'), sb.rpc('quiz_folder_list')])
      if (q.error || r.error) throw q.error || r.error
      quizzes = q.data; failed = false
      if (p.data) decks = Object.fromEntries(p.data.map(x => [x.quiz_id, x]))
      live = new Set(r.data.filter(x => x.status === 'open').map(x => x.quiz_id))
      started = new Set(r.data.filter(x => x.status !== 'draft').map(x => x.quiz_id))
      if (f.data) { folders = f.data.folders; home = f.data.quizzes }
      if (folders && !folder(cur)) cur = null
    } catch { failed = true; if (quizzes) toast('Ingen kontakt med databasen just nu') }
    draw(); checkReady()
  }
  const nextQuiz = () => (quizzes || []).filter(z => z.quiz_date && !past(z)).sort((a, b) => a.quiz_date.localeCompare(b.quiz_date) || a.created_at.localeCompare(b.created_at))[0]
  // Redo för kvällen? Samma koll som i redigeraren, för nästa quiz
  async function checkReady() {
    const z = nextQuiz(); if (!z) return
    try {
      const deck = await rpc('get_presentation', { p_quiz: z.id }), slides = deck?.slides || []
      slides.forEach(s => { s.kind ||= 'slide'; s.items ||= [] })
      // Utan frågor bland slajderna kan de ligga kvar i den gamla frågeredigeraren, och då går det inte att säga något här
      ready = { id: z.id, left: slides.length && !deck.quizInSlides ? null : issues(quizFromDeck({ ...deck, slides })).length + pastLine({ ...deck, slides }).length }
    } catch { ready = null }
    const el = $('gready'); if (el && el.dataset.id === z.id) el.innerHTML = readyHTML(z)
  }
  const readyHTML = z => live.has(z.id) ? '<span class="gok">● Pågår just nu</span>'
    : started.has(z.id) ? '<span class="mut">Quizet har börjat, så frågorna är låsta.</span>'
    : ready?.id !== z.id || ready.left == null ? ''
    : ready.left ? `<a href="${url(z, '&presentation#redo')}"><span class="cnt">${ready.left}</span><u>${ready.left === 1 ? 'En sak' : `${ready.left} saker`} kvar innan ni är redo</u></a>`
    : '<span class="gok"><span class="cnt ok">✓</span>Redo för kvällen</span>'

  // ---------- Rita ----------
  function draw() { drawSide(); drawMain() }
  const nameBox = f => `<input class="mlname" value="${esc(f.name)}" maxlength="60" placeholder="Mappens namn" aria-label="Mappens namn">`
  function drawSide() {
    const el = $('gside'); el.hidden = !folders; if (!folders) return
    const top = el.scrollTop
    const count = id => quizzes.filter(z => pathOf(home[z.id]).some(f => f.id === id)).length
    const line = (f, depth) => `<div class="gf" style="--d:${depth}" data-fid="${f.id}" data-to="${f.id}" draggable="${editId !== f.id}">${editId === f.id ? `<span class="mlin"${tint(f)}>${ic('folder')}</span>${nameBox(f)}`
      : `<button data-g="go"${cur === f.id ? ' aria-current="true"' : ''}><span class="mlin"${tint(f)}>${ic('folder')}</span><b>${esc(f.name)}</b><small>${count(f.id)}</small></button>`}</div>${inside(f.id).map(x => line(x, depth + 1)).join('')}`
    el.innerHTML = `<div class="gf" style="--d:0" data-to=""><button data-g="go"${cur ? '' : ' aria-current="true"'}><span class="mlin">${ic('list')}</span><b>Alla quiz</b><small>${quizzes.length}</small></button></div>
      ${inside(null).map(f => line(f, 0)).join('')}<button class="gadd" data-g="newf">${ic('plus')} Ny mapp</button>
      <button class="gadd gbin" data-g="file">${ic('up')} Ladda upp quizfil</button>
      <button class="gadd" data-g="bin">${ic('trash')} Papperskorg och kopior</button>`
    el.scrollTop = top
  }
  const cover = z => decks[z.id]?.first ? slideHTML(decks[z.id].first) : '<div class="stage gempty"><span>Inga slajdar än</span></div>'
  const facts = z => { const g = decks[z.id] || {}, n = (k, one, many) => k ? `${k} ${k === 1 ? one : many}` : ''; return [n(g.slides, 'slajd', 'slajdar'), n(g.questions, 'fråga', 'frågor')].filter(Boolean).join(' · ') }
  const more = z => ib('x', 'more', `Mer om ${esc(z.title)}`, { attr: 'data-g="more"' })
  const inFolder = z => homeOf(z.id) && homeOf(z.id) !== cur ? `<span class="mlin gin"${tint(folder(home[z.id]))}>${ic('folder')}${esc(pathText(home[z.id]))}</span>` : ''
  const card = z => `<article class="gcard${past(z) ? ' past' : ''}" data-id="${z.id}" draggable="true">
      <a class="gthumb" href="${url(z, '&presentation')}" draggable="false" aria-label="Redigera ${esc(z.title)}">${cover(z)}${live.has(z.id) ? '<span class="glive">● Pågår</span>' : ''}</a>
      <div class="gmeta"><h3 title="${esc(z.title)}">${esc(z.title)}</h3>${more(z)}<div><small>${z.quiz_date ? `${shortDate(z.quiz_date)}${past(z) ? '' : `, ${inDays(daysTo(z.quiz_date))}`}` : 'Inget datum'}</small><small>${facts(z)}</small>${inFolder(z)}</div>
        <a class="gplay" href="${url(z)}" draggable="false" aria-label="Kör ${esc(z.title)}">Kör</a></div></article>`
  const hero = z => `<article class="ghero" data-id="${z.id}" draggable="true">
      <a class="gthumb" href="${url(z, '&presentation')}" draggable="false" aria-label="Redigera ${esc(z.title)}">${cover(z)}</a>
      <div class="ghtxt"><p class="gkick">Nästa quiz ${inDays(daysTo(z.quiz_date))}</p><h2>${esc(z.title)}</h2>
        <p class="mut">${longDate(z.quiz_date).replace(/^./, c => c.toUpperCase())}${facts(z) ? ` · ${facts(z)}` : ''}</p>${inFolder(z)}
        <p class="gready" id="gready" data-id="${z.id}">${readyHTML(z)}</p>
        <div class="gacts"><a class="gb main" href="${url(z, '&presentation')}" draggable="false">${ic('text')} Redigera</a><a class="gb" href="${url(z)}" draggable="false">${ic('play')} Kör</a>${more(z)}</div></div></article>`

  function sorted(list) {
    const d = z => z.quiz_date || '', cmp = { new: (a, b) => d(b).localeCompare(d(a)), old: (a, b) => (d(a) || '9').localeCompare(d(b) || '9'), name: (a, b) => a.title.localeCompare(b.title, 'sv', { numeric: true }) }
    if (sort !== 'next') return [...list].sort(cmp[sort])
    // De kommande närmast först, sedan de utan datum och sist de som har varit
    return [...list.filter(z => z.quiz_date && !past(z)).sort(cmp.old), ...list.filter(z => !z.quiz_date), ...list.filter(past).sort(cmp.new)]
  }
  function drawMain() {
    const el = $('glist'), words = find.toLowerCase().split(/\s+/).filter(Boolean), f = folder(cur), up = pathOf(cur).slice(0, -1)
    $('gtitle').innerHTML = words.length ? '<h1>Sökträffar</h1>'
      : `${up.map(x => `<button class="gup" data-g="go" data-fid="${x.id}" data-to="${x.id}">${esc(x.name)}</button><i aria-hidden="true">›</i>`).join('')}<h1>${esc(f?.name || 'Mina quiz')}</h1>${f ? ib('x', 'more', `Mer om mappen ${esc(f.name)}`, { attr: `data-g="more" data-fid="${f.id}"` }) : ''}`
    if (!quizzes) { el.innerHTML = failed ? '<p>Det gick inte att hämta quizen. <button class="linkb" data-g="retry">Försök igen</button></p>' : '<p class="mut">Hämtar quizen…</p>'; return }
    // Sökningen letar i alla mappar
    const list = sorted(quizzes.filter(z => words.length ? words.every(w => `${z.title} ${z.quiz_date || ''} ${z.quiz_date ? longDate(z.quiz_date) : ''} ${pathText(home[z.id])}`.toLowerCase().includes(w)) : !cur || homeOf(z.id) === cur))
    const next = !cur && !words.length && nextQuiz(), rest = list.filter(z => z !== next)
    const subs = cur && !words.length ? inside(cur).filter(x => x.id !== 'ny') : []
    el.innerHTML = `${next ? hero(next) : ''}
      ${subs.length ? `<div class="gsubs">${subs.map(x => `<button data-g="go" data-fid="${x.id}" data-to="${x.id}"><span class="mlin"${tint(x)}>${ic('folder')}${esc(x.name)}</span></button>`).join('')}</div>` : ''}
      ${rest.length ? `${next ? '<h2 class="gh">Alla andra quiz</h2>' : ''}<div class="ggrid">${rest.map(card).join('')}</div>`
      : next ? '' : `<p class="mut gnone">${words.length ? 'Inget quiz passar in på sökningen.' : cur ? 'Mappen är tom. Dra hit ett quiz, eller skapa ett nytt så hamnar det här.' : 'Här är det tomt än. Skapa ert första quiz med knappen Nytt quiz.'}</p>`}`
  }

  // ---------- Mapparna ----------
  function goTo(id) {
    cur = id || null; find = ''; $('gfind').value = ''; editId = null
    try { sessionStorage.setItem('mina-quiz-mapp', cur || '') } catch {}
    draw(); $('gmain').scrollTop = 0
  }
  function editName(id) { editId = id; drawSide(); const i = $('gside').querySelector('.mlname'); i.focus(); i.select() }
  function newFolder(parent) { if (folder('ny')) return; folders.push({ id: 'ny', parent, name: '' }); editName('ny') }
  async function saveName(id, v) {
    editId = null; v = v.trim(); const f = folder(id), old = f?.name
    if (id === 'ny') {
      folders = folders.filter(x => x !== f); draw()
      if (v) try { const made = await rpc('quiz_folder_save', { p_id: null, p_name: v, p_parent: f.parent }); folders = [...folders.filter(x => x.id !== made.id), made] } catch (e) { toast(nice(e)) }
    } else if (f && v && v !== old) { f.name = v; rpc('quiz_folder_save', { p_id: id, p_name: v, p_parent: null }).catch(e => { f.name = old; toast(nice(e)); draw() }) }
    if (!editId) draw()
  }
  async function setColor(f, c) {
    const old = f.color; f.color = c || null; draw()
    try { await rpc('quiz_folder_color', { p_id: f.id, p_color: c || null }) } catch (e) { f.color = old; toast(nice(e)); draw() }
  }
  async function move(id, fid, to) {
    if ((fid ? folder(fid)?.parent || null : homeOf(id)) === to) return
    if (fid && pathOf(to).some(f => f.id === fid)) return toast('En mapp kan inte ligga i sig själv')
    if (fid) folder(fid).parent = to; else if (to) home[id] = to; else delete home[id]
    draw()
    const name = fid ? `Mappen ${folder(fid).name}` : quiz(id).title
    try { await rpc('quiz_move', { p_quizzes: fid ? [] : [id], p_folders: fid ? [fid] : [], p_to: to }); toast(to ? `${name} ligger nu i ${folder(to)?.name || 'mappen'}` : `${name} ligger inte längre i någon mapp`) }
    catch (e) { toast(nice(e)); load() }
  }

  // ---------- Menyn ----------
  const menu = createMenu(app, choose)
  function openMenu(x, y, { id, fid }) {
    const z = quiz(id), f = folder(fid), why = z && (isTest(z) ? 'behövs av startsidan' : live.has(z.id) ? 'pågår just nu' : '')
    const html = z ? row('edit', 'Redigera') + row('run', 'Kör') + '<hr>' + row('rename', 'Byt namn eller datum') + row('dup', 'Duplicera') + row('save', 'Spara som fil') + (folders ? row('to', 'Flytta till…') : '') + '<hr>'
        + row('del', `Ta bort${why ? `<kbd>${why}</kbd>` : ''}`, ` class="danger"${why ? ' disabled' : ''}`)
      : f ? row('go', 'Öppna') + row('new', 'Nytt quiz här') + row('sub', 'Ny undermapp') + '<hr>' + colorRow(f) + '<hr>' + row('to', 'Flytta till…') + row('rename', 'Byt namn') + row('del', 'Ta bort mappen', ' class="danger"')
      : row('new', 'Nytt quiz') + row('file', 'Ladda upp quizfil') + (folders ? row('newf', 'Ny mapp') : '')
    menu.open(x, y, html, { id: z?.id, fid: f?.id })
  }
  function choose(b, about) {
    const c = b.dataset.c, v = b.dataset.v, { id, fid } = about, z = quiz(id), f = folder(fid)
    if (c === 'to') return menu.fill(moveRows(tree, { out: f ? 'Längst ut' : OUT, skip: fid, now: f ? f.parent || null : homeOf(id) }))
    menu.close()
    if (c === 'move') return move(id, fid, v || null)
    if (c === 'new') return askNew(fid ?? cur)
    if (c === 'newf') return newFolder(cur)
    if (c === 'file') return pickFile()
    if (f) {
      if (c === 'go') return goTo(fid)
      if (c === 'sub') return newFolder(fid)
      if (c === 'color') return setColor(f, v)
      if (c === 'rename') return editName(fid)
      if (c === 'del') return askFolder(f)
    }
    if (!z) return
    if (c === 'edit') location.href = url(z, '&presentation')
    if (c === 'run') location.href = url(z)
    if (c === 'rename') askRename(z)
    if (c === 'dup') duplicate(z)
    if (c === 'save') askSave(z)
    if (c === 'del') askDelete(z)
  }
  app.addEventListener('contextmenu', e => {
    if (menu.contains(e.target)) return e.preventDefault()
    if (!quizzes || !e.target.closest('.gwork') || e.target.closest('input, select')) return   // i ett textfält är webbläsarens egen meny bättre
    e.preventDefault()
    const c = e.target.closest('[data-id], [data-fid]'), { id, fid } = c?.dataset || {}; if (fid === 'ny') return
    // Från tangentbordet finns ingen musposition
    const r = !e.clientX && !e.clientY && (c || $('gmain')).getBoundingClientRect()
    openMenu(r ? r.left + 20 : e.clientX, r ? r.top + 20 : e.clientY, { id, fid })
  })

  // ---------- Rutorna ----------
  // En ruta med rubrik, innehåll och två knappar. run körs när man trycker på den röda, och rutan stängs om det gick bra.
  function ask(title, body, go, run) {
    dlg.innerHTML = `<form><h2>${title}</h2>${body}<div class="gdact"><button type="button" class="gb" data-g="shut">Avbryt</button><button class="gb main">${go}</button></div></form>`
    const form = dlg.querySelector('form')
    form.onsubmit = async e => {
      e.preventDefault(); const b = form.querySelector('.main'); if (b.disabled) return
      b.disabled = true
      try { await run(form); dlg.close() } catch (err) { b.disabled = false; toast(nice(err)) }
    }
    dlg.showModal(); return form
  }
  const fields = (title = '', date = '') => `<label for="nt">Namn</label><input id="nt" value="${esc(title)}" placeholder="Musikquiz februari" required maxlength="80">
    <label for="nd">Datum</label><input id="nd" type="date" value="${esc(date)}">`
  function askNew(at) {
    const opts = (id, depth) => inside(id).filter(f => f.id !== 'ny').map(f => `<option value="${f.id}"${f.id === at ? ' selected' : ''}>${'\u2003'.repeat(depth)}${esc(f.name)}</option>${opts(f.id, depth + 1)}`).join('')
    ask('Nytt quiz', `${fields()}${folders?.length ? `<label for="nf">Mapp</label><select id="nf"><option value="">${OUT}</option>${opts(null, 0)}</select>` : ''}`, 'Skapa och bygg', async form => {
      const code = await rpc('create_quiz', { p_title: form.querySelector('#nt').value, p_date: form.querySelector('#nd').value || null })
      const to = form.querySelector('#nf')?.value
      if (to) await place(code, to)
      location.href = `/?vard&quiz=${encodeURIComponent(code)}&presentation`
    })
  }
  // Lägg ett nyss skapat quiz i en mapp. Går det inte finns quizet ändå, utanför mapparna.
  async function place(code, to) {
    try { const { data } = await sb.from('quizzes').select('id').eq('join_code', code).single(); await rpc('quiz_move', { p_quizzes: [data.id], p_folders: [], p_to: to }) }
    catch { toast('Quizet skapades, men hamnade utanför mappen') }
  }
  const askRename = z => ask('Byt namn eller datum', fields(z.title, z.quiz_date || ''), 'Spara', async form => {
    await rpc('update_quiz', { p_quiz: z.id, p_title: form.querySelector('#nt').value, p_date: form.querySelector('#nd').value || null }); await load()
  })
  const askDelete = z => ask(`Ta bort ”${esc(z.title)}”?`, '<p>Quizet hamnar i papperskorgen, med slajder, frågor, lag och poäng. Där ligger det i 30 dagar, sedan försvinner det för alltid.</p>', 'Ta bort', async () => {
    await rpc('delete_quiz', { p_quiz: z.id }); toast(`”${z.title}” ligger i papperskorgen`); await load()
  }).querySelector('[data-g=shut]').focus()
  const askFolder = f => ask(`Ta bort mappen ”${esc(f.name)}”?`, `<p>Inga quiz försvinner. Det som ligger i mappen ${f.parent ? `flyttas till ${esc(folder(f.parent).name)}` : 'finns kvar under Alla quiz'}.</p>`, 'Ta bort mappen', async () => {
    await rpc('quiz_folder_delete', { p_id: f.id }); if (cur === f.id) cur = f.parent; await load()
  }).querySelector('[data-g=shut]').focus()
  async function duplicate(z) {
    try {
      const code = await call('duplicate_quiz', { p_quiz: z.id })
      toast(`Kopia av ”${z.title}” skapad`)
      if (homeOf(z.id)) await place(code, homeOf(z.id))
    } catch {}
    load()
  }

  // ---------- Quizet som en fil på datorn ----------
  const mb = n => n < 1e5 ? 'under 0,1 MB' : `${(n / 1e6).toLocaleString('sv-SE', { maximumFractionDigits: n < 1e7 ? 1 : 0 })} MB`
  const names = list => list.map(m => `”${m.name || 'en fil utan namn'}”`).join(', ')
  // Som ask, men för arbete som tar tid: rutan visar hur långt det har kommit, och Avbryt eller Esc stoppar.
  // run får ({ signal, onStep }, form) och ger texten som står kvar i rutan när det är klart, eller inget om den ska stängas
  function askWork(title, body, go, run) {
    const stop = new AbortController(), stay = e => e.preventDefault()   // fråga innan fliken stängs mitt i
    const form = ask(title, `<div class="gwhat">${body}</div><div class="gprog" hidden><progress max="1" value="0" aria-label="Hur långt det har kommit"></progress><p class="mut" role="status"></p></div>`, go, () => {})
    dlg.addEventListener('close', () => stop.abort(), { once: true })
    form.onsubmit = async e => {
      e.preventDefault(); const b = form.querySelector('.main'), what = form.querySelector('.gwhat'), prog = form.querySelector('.gprog'); if (b.disabled) return
      b.disabled = true; what.inert = true; prog.hidden = false; addEventListener('beforeunload', stay)
      const onStep = (part, text) => { prog.querySelector('progress').value = part; prog.querySelector('p').textContent = text }
      try {
        const said = await run({ signal: stop.signal, onStep }, form)
        if (stop.signal.aborted) return
        if (!said) return dlg.close()
        what.inert = false; what.innerHTML = said; prog.hidden = true; b.remove(); form.querySelector('[data-g=shut]').textContent = 'Stäng'
      } catch (err) { if (!stop.signal.aborted) { b.disabled = false; what.inert = false; prog.hidden = true; toast(nice(err)) } }
      finally { removeEventListener('beforeunload', stay) }
    }
    return form
  }
  async function askSave(z) {
    let all; toast('Kollar vad som finns i quizet…')
    try { all = await lookInto(z.id) } catch (e) { return toast(nice(e)) }
    if (dlg.open) return
    const sum = list => list.reduce((s, m) => s + m.size, 0), n = (k, one, many) => { const c = all.media.filter(m => m.kind === k).length; return c ? `${c} ${c === 1 ? one : many}` : '' }
    const films = all.media.filter(m => m.kind === 'video'), rest = sum(all.media) - sum(films)
    const what = [n('image', 'bild', 'bilder'), n('audio', 'ljud', 'ljud'), n('video', 'video', 'videor')].filter(Boolean)
    const form = askWork(`Spara ”${esc(z.title)}” som fil`, `<p>Allt hamnar i en enda fil: slajder, frågor, facit och anteckningar${what.length ? `, och ${what.join(', ').replace(/, ([^,]*)$/, ' och $1')}` : ''}. Lag och svar följer inte med.</p>
      ${films.length ? `<label class="gcheck"><input type="checkbox" id="gfilm" checked> Ta med ${films.length === 1 ? 'videon' : 'videorna'} (${mb(sum(films))})</label>` : ''}
      <p><b id="gsize">Ungefär ${mb(sum(all.media))}</b></p>
      <p class="mut">YouTube, Vimeo och GIF:ar följer med som länkar. Facit ligger i filen, så låt inte lagen få tag på den.</p>`, 'Spara på datorn', async (work, f) => {
      const { blob, name, lost } = await saveQuiz(all, { ...work, video: f.querySelector('#gfilm')?.checked ?? true })
      const a = document.createElement('a'), href = URL.createObjectURL(blob)
      a.href = href; a.download = name; a.click(); dlg.addEventListener('close', () => setTimeout(() => URL.revokeObjectURL(href), 60e3), { once: true })
      return `<p class="gok">✓ ${esc(name)} (${mb(blob.size)})</p><p>Filen hamnar där webbläsaren brukar lägga nedladdningar. Kom det ingen? <a href="${href}" download="${esc(name)}">Spara den här</a>.</p>${lost.length ? `<p class="err">Saknas i filen, för de finns inte längre på servern: ${esc(names(lost))}.</p>` : ''}`
    })
    form.querySelector('#gfilm')?.addEventListener('change', e => { form.querySelector('#gsize').textContent = `Ungefär ${mb(rest + (e.target.checked ? sum(films) : 0))}` })
  }
  // iPhone och Android känner inte igen .quizahoy, så alla filer går att välja och innehållet kollas i stället
  function pickFile() {
    const i = document.createElement('input'); i.type = 'file'
    if (!/iPhone|iPad|Android/.test(navigator.userAgent) && !navigator.maxTouchPoints) i.accept = EXT
    i.onchange = () => { if (i.files[0]) askUpload(i.files[0]) }
    i.click()
  }
  async function askUpload(file) {
    const at = cur; let x
    try { x = await openQuiz(file) } catch (e) { return toast(nice(e)) }
    if (dlg.open) return
    const n = x.quiz.deck?.slides.length || 0, same = quizzes?.some(z => z.title === x.quiz.title)
    askWork('Ladda upp quizfil', `<p>${n} ${n === 1 ? 'slajd' : 'slajdar'}${x.quiz.date ? ` · ${shortDate(x.quiz.date)}` : ''} · ${mb(file.size)}</p>
      <label for="nt">Namn</label><input id="nt" value="${esc(same ? `${x.quiz.title.slice(0, 68)} (från fil)` : x.quiz.title.slice(0, 80))}" required maxlength="80">
      <p class="mut">Det blir ett nytt quiz, så inget ni har i dag skrivs över.</p>`, 'Ladda upp', async (work, f) => {
      const title = f.querySelector('#nt').value, { code, lost } = await uploadQuiz(x, title, work)
      if (at) await place(code, at)
      await load(); toast(`”${title}” är skapat`)
      return lost.length ? `<p class="gok">✓ Quizet är skapat</p><p class="err">Det här följde inte med i filen och finns inte i biblioteket: ${esc(names(lost))}. Lägg in det på nytt på slajderna.</p>` : ''
    })
  }

  // ---------- Papperskorgen och säkerhetskopiorna ----------
  let saved = null   // hur det gick med dagens kopia: { at } eller { error }
  const when = at => { const d = new Date(at), t = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' }); return ymd(d) === ymd(new Date()) ? `i dag ${t}` : `${shortDate(ymd(d))} ${t}` }
  const binLine = (title, info, attr, label) => `<li><span><b>${esc(title)}</b><small>${info}</small></span><button type="button" class="gb" ${attr}>${label}</button></li>`
  async function openBin() {
    dlg.innerHTML = `<div class="gbinbox"><h2>Papperskorg och kopior</h2>
      <section><h3>Papperskorgen</h3><div id="gtrash"><p class="mut">Hämtar…</p></div></section>
      <section><h3>Säkerhetskopior</h3><p class="mut">Quizen kopieras av sig själva när ni är inne här. Lag, namn, svar och själva bild-, ljud- och videofilerna ingår inte.</p>
        <p id="gsaved"></p><div id="gcopies"><p class="mut">Hämtar…</p></div></section>
      <div class="gdact"><button type="button" class="gb main" data-g="shut">Stäng</button></div></div>`
    dlg.showModal(); drawTrash(); drawCopies()
  }
  async function drawTrash() {
    let html
    try {
      const list = await listTrash()
      html = list.length ? `<ul class="gbl">${list.map(t => binLine(t.title, `${t.slides} ${t.slides === 1 ? 'slajd' : 'slajdar'} · försvinner om ${t.left} ${t.left === 1 ? 'dag' : 'dagar'}`, `data-g="untrash" data-id="${t.id}"`, 'Återställ')).join('')}</ul>` : '<p class="mut">Papperskorgen är tom.</p>'
    } catch (e) { html = `<p class="err">${esc(nice(e))}</p>` }
    if ($('gtrash')) $('gtrash').innerHTML = html
  }
  async function drawCopies() {
    saved = await backup()
    if (!$('gsaved')) return
    $('gsaved').innerHTML = saved.error ? `<span class="err">Dagens kopia kunde inte sparas. ${esc(nice(saved.error))}</span>` : saved.at ? `<span class="gok">✓ Senast sparad ${when(saved.at)}</span>` : ''
    let html
    try {
      const list = await listCopies()
      html = list.length ? `<label for="gday">Visa quizen som de såg ut</label><select id="gday"><option value="">Välj dag…</option>${list.map(c => `<option value="${esc(c.day)}">${longDate(c.day)}</option>`).join('')}</select><div id="gcopy"></div>` : '<p class="mut">Det finns ingen kopia än.</p>'
    } catch (e) { html = `<p class="err">${esc(nice(e))}</p>` }
    if ($('gcopies')) $('gcopies').innerHTML = html
  }
  let copy = null   // den öppnade kopian: { day, quizzes }
  async function openCopy(day) {
    const el = $('gcopy'); copy = null; el.innerHTML = day ? '<p class="mut">Hämtar…</p>' : ''; if (!day) return
    let html
    try {
      const c = await getCopy(day)
      if ($('gday')?.value !== day) return
      copy = { day, quizzes: c.quizzes }
      html = `<ul class="gbl">${c.quizzes.map((z, i) => { const n = z.deck?.slides?.length || 0; return binLine(z.title, `${z.date ? `${shortDate(z.date)} · ` : ''}${n} ${n === 1 ? 'slajd' : 'slajdar'}`, `data-g="uncopy" data-n="${i}"`, 'Hämta tillbaka') }).join('')}</ul><p class="mut">Det blir ett nytt quiz, så inget ni har i dag skrivs över.</p>`
    } catch (e) { html = `<p class="err">${esc(nice(e))}</p>` }
    if ($('gcopy')) $('gcopy').innerHTML = html
  }
  async function bringBack(b, run) {
    if (b.disabled) return
    b.disabled = true
    try { toast(await run()); dlg.close(); await load() } catch (e) { b.disabled = false; toast(nice(e)) }
  }
  dlg.addEventListener('change', e => { if (e.target.id === 'gday') openCopy(e.target.value) })

  // ---------- Klick, tangenter och dra och släpp ----------
  app.addEventListener('click', e => {
    if (e.target === dlg) { if (!dlg.querySelector('.gprog:not([hidden])')) dlg.close(); return }   // ett klick bredvid ska inte avbryta en lång hämtning
    const b = e.target.closest('[data-g]'); if (!b) return
    const g = b.dataset.g, at = b.closest('[data-id], [data-fid]')?.dataset || {}
    if (g === 'shut') dlg.close()
    if (g === 'go') goTo(at.fid)
    if (g === 'new') askNew(cur)
    if (g === 'newf') newFolder(null)
    if (g === 'bin') openBin()
    if (g === 'file') pickFile()
    if (g === 'untrash') bringBack(b, async () => { await restoreTrash(b.dataset.id); return 'Quizet är tillbaka' })
    if (g === 'uncopy') bringBack(b, async () => { const z = copy.quizzes[+b.dataset.n], t = `${z.title.slice(0, 60)} (kopia ${shortDate(copy.day)})`; await restoreCopy(z, t); return `”${t}” är skapat` })
    if (g === 'retry') { failed = false; drawMain(); load() }
    if (g === 'more') { const r = b.getBoundingClientRect(); openMenu(r.left, r.bottom + 4, at) }
  })
  $('gfind').addEventListener('input', e => { find = e.target.value; drawMain() })
  $('gsort').addEventListener('change', e => { sort = e.target.value; try { localStorage.setItem('mina-quiz-ordning', sort) } catch {}; drawMain() })
  app.addEventListener('focusout', e => { if (e.target.matches('.mlname') && editId) saveName(editId, e.target.value) })
  app.addEventListener('keydown', e => {
    if (!e.target.matches('.mlname')) return
    if (e.key === 'Enter') e.target.blur()
    if (e.key === 'Escape') { if (editId === 'ny') folders = folders.filter(f => f.id !== 'ny'); editId = null; drawSide() }
  })
  const lit = el => app.querySelectorAll('.over').forEach(x => { if (x !== el) x.classList.remove('over') })
  const dragDone = () => { drag = null; lit(null); document.body.classList.remove('gmoving') }   // körs även vid drop, för då ritas kortet om och dragend uteblir
  app.addEventListener('dragstart', e => {
    const c = e.target.closest?.('[draggable=true]'); if (!c || !folders) return
    drag = { id: c.dataset.id, fid: c.dataset.fid }
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', '')
    setTimeout(() => { if (drag) document.body.classList.add('gmoving') })
  })
  app.addEventListener('dragover', e => {
    if (!drag) return
    const to = e.target.closest?.('[data-to]'), no = !to || (drag.fid && to.dataset.to === drag.fid)
    lit(no ? null : to); if (no) return
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'; to.classList.add('over')
  })
  app.addEventListener('drop', e => {
    const to = drag && e.target.closest?.('[data-to]'); if (!to) return
    e.preventDefault(); const d = drag; dragDone(); move(d.id, d.fid, to.dataset.to || null)
  })
  app.addEventListener('dragend', dragDone)
  // Hämta på nytt när man kommer tillbaka, så att det den andra värden gjort syns
  const again = () => { if (document.visibilityState === 'visible' && quizzes && !editId && !drag && !dlg.open) load() }
  document.addEventListener('visibilitychange', again)
  window.addEventListener('pageshow', e => { if (e.persisted) again() })

  drawMain(); await load(); backup()
}
