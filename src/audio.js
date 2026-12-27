// Ljudspelaren i Kör quiz. Alla ljudfiler laddas ner i förväg när quizet öppnas,
// så att ett hack i wifi aldrig hörs. Ljudet spelas från värddatorn som vanligt
// ljud i webbläsaren och tar inte över något annat (Spotify spelar vidare som vanligt).
import { esc } from './ui.js'
import { audioClips } from './slides.js'
import { getFile } from './offline.js'

const fmt = s => !Number.isFinite(s) ? '–:––' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// iPhone och iPad struntar i när en webbsida ändrar volymen på ett ljud. Där går ljudet
// i stället genom en volymratt i Web Audio. På datorn används den vanliga volymen.
const volumeWorks = (() => { try { const a = new Audio(); a.volume = 0.5; return a.volume === 0.5 } catch { return false } })()

export function createMixer({ onVideo = () => {}, onVolume = () => {}, onRelease = () => {}, onState = () => {} } = {}) {
  const clips = new Map()   // id -> { id, name, url, slide, nr, el: Audio, state: 'loading'|'ready'|'stream'|'error' }
  const panel = document.createElement('div')
  panel.className = 'mixer'
  const volPanel = document.createElement('div'); volPanel.className = 'volpanel'   // volymen ligger för sig, under storbilden i Kör quiz
  let slideId = null, slideObj = null, vstate = {}, vol = Number(localStorage.getItem('ljud-volym') ?? 1)
  if (!Number.isFinite(vol) || vol < 0 || vol > 1) vol = 1
  // Medan man drar i ett reglage ritas panelen inte om, annars tappar man greppet om det
  let busy = false, dirty = false, ctx = null, blocked = false, lastN = null
  // k är ljudets egen nivå: quizlåtarna sänks medan en ljudknapp spelar, och ljudknapparna tonas ut
  const level = c => vol * (c.k ?? 1)
  const setVol = c => { const v = level(c); c.el.volume = v; if (c.gain) c.gain.gain.value = v; if (out && !c.here && !c.el.paused) out({ cmd: 'vol', id: c.id, vol: v }) }
  // När storbilden castas hörs ljuden ur tv:n. Då spelar datorn dem tyst, så att tidslinjen och knapparna
  // fungerar som vanligt, och skickar samma tryck till tv:n (se cast.js). here: tv:n klarade inte filen.
  let out = null
  const tell = (c, cmd) => { if (out && !c.here) out({ cmd, id: c.id, url: c.url, t: c.el.currentTime, vol: level(c) }) }
  const hush = c => { c.el.muted = !!out && !c.here }
  function setOut(send) {
    out = send
    for (const c of clips.values()) { c.here = false; hush(c); tell(c, c.el.paused ? 'load' : 'play') }
  }
  function playHere(id) { const c = clips.get(id); if (c && out) { c.here = true; hush(c) } }
  // Kopplas in första gången ett ljud spelas, eftersom webbläsaren kräver ett tryck först
  function gainFor(c) {
    if (volumeWorks) return
    try {
      ctx ||= new (window.AudioContext || window.webkitAudioContext)()
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      if (c.gain) return
      c.gain = ctx.createGain(); c.gain.gain.value = level(c)
      ctx.createMediaElementSource(c.el).connect(c.gain).connect(ctx.destination)
    } catch {}
  }

  // Hämta filen helt till datorn (se offline.js). Går det inte spelas den direkt från nätet i stället.
  async function fetchClip(c) {
    c.state = 'loading'; draw()
    try {
      c.el.src = URL.createObjectURL(await getFile(c.url)); c.state = 'ready'
    } catch { if (!volumeWorks) c.el.crossOrigin = 'anonymous'; c.el.src = c.url; c.el.preload = 'auto'; c.state = 'stream' }
    draw()
  }

  let deckClips = [], board = []
  const load = deck => { deckClips = audioClips(deck); sync() }
  // Ljudknapparna (ljudknappar.js) ligger bland de andra ljuden, men syns inte i ljudrutan
  const setBoard = list => { board = list.map(b => ({ ...b, board: true })); sync() }
  function sync() {
    const list = [...deckClips, ...board], seen = new Set()
    for (const a of list) {
      seen.add(a.id)
      const c = clips.get(a.id)
      if (c) { Object.assign(c, { name: a.name, slide: a.slide, nr: a.nr }); if (c.url === a.url) continue; c.el.pause() }
      const el = new Audio()
      const n = { ...a, el, state: 'loading', k: a.board || !boardOn() ? 1 : DUCK }; setVol(n); hush(n)
      el.addEventListener('play', () => tell(n, 'play'))
      el.addEventListener('pause', () => { if (!el.ended) tell(n, 'pause') })   // tar ljudet slut av sig självt får tv:n spela klart
      el.addEventListener('seeked', () => tell(n, 'seek'))
      for (const ev of ['play', 'pause', 'ended', 'loadedmetadata']) el.addEventListener(ev, () => { if (n.board) duck(); draw() })
      el.addEventListener('timeupdate', () => tick(n))
      clips.set(a.id, n); fetchClip(n); tell(n, 'load')
    }
    for (const [id, c] of clips) if (!seen.has(id) && c.el.paused) { if (c.el.src.startsWith('blob:')) URL.revokeObjectURL(c.el.src); clips.delete(id) }
    draw()
  }

  // ---------- Ljudknapparna ----------
  // Ett tryck spelar, ett till tonar ut. Ett nytt ljud tar över efter det förra. Quizlåten sänks så länge.
  const DUCK = 0.25
  const boardOn = () => [...clips.values()].some(c => c.board && !c.el.paused && !c.fading)
  // Nivån räknas ut från klockan, så att toningen blir klar även om fönstret ligger i bakgrunden
  function ramp(c, to, ms, done) {
    clearInterval(c.ramp); c.to = to
    const from = c.k ?? 1, t0 = performance.now()
    c.ramp = setInterval(() => {
      const p = Math.min(1, (performance.now() - t0) / ms)
      c.k = from + (to - from) * p; setVol(c)
      if (p === 1) { clearInterval(c.ramp); done?.() }
    }, 40)
  }
  function duck() {
    const to = boardOn() ? DUCK : 1
    for (const c of clips.values()) if (!c.board && (c.to ?? 1) !== to) {
      if (c.el.paused) { clearInterval(c.ramp); c.k = c.to = to; setVol(c) } else ramp(c, to, to < 1 ? 200 : 700)
    }
  }
  const fadeOut = (c, ms) => { c.fading = true; ramp(c, 0, ms, () => { c.fading = false; c.el.pause(); c.el.currentTime = 0 }); duck(); draw() }
  function press(c) {
    if (!c?.board || c.state === 'loading') return
    if (!c.el.paused && !c.fading) return fadeOut(c, 600)
    for (const x of clips.values()) if (x.board && x !== c && !x.el.paused && !x.fading) fadeOut(x, 200)
    clearInterval(c.ramp); c.fading = false; c.k = c.to = 1; gainFor(c); setVol(c); c.el.currentTime = 0
    if (!c.el.paused) { duck(); return draw() }
    c.el.play().then(() => { blocked = false; draw() }, e => { blocked = e?.name === 'NotAllowedError'; duck(); draw() })
  }
  const boardState = id => { const c = clips.get(id); return !c || c.state === 'loading' ? 'loading' : !c.el.paused && !c.fading ? 'on' : 'off' }

  function setSlide(id, obj) {
    const key = JSON.stringify(obj?.items?.filter(i => i.type === 'video') || [])
    if (id !== slideId) { vstate = {}; (obj?.items || []).forEach((it, i) => { if (it.type === 'video' && it.autoplay) vstate[i] = 'play' }) }
    if (id !== slideId || key !== slideObj?.key) { slideId = id; slideObj = obj ? { obj, key } : null; draw() }
  }

  // Uppdatera bara tidslinjen medan ljudet spelar, så man kan dra i den utan att den hoppar
  function tick(c) {
    onState(true)
    const row = panel.querySelector(`[data-clip="${c.id}"]`); if (!row) return
    const r = row.querySelector('input[data-f=seek]')
    if (r && document.activeElement !== r) r.value = c.el.duration ? c.el.currentTime / c.el.duration * 1000 : 0
    row.querySelector('.atime').textContent = `${fmt(c.el.currentTime)} / ${fmt(c.el.duration)}`
  }

  function rowHTML(c, other) {
    const playing = !c.el.paused, d = c.el.duration
    return `<div class="aclip${playing ? ' playing' : ''}" data-clip="${esc(c.id)}">
      <button class="aplay" data-au="toggle" aria-label="${playing ? 'Pausa' : 'Spela'} ${esc(c.name)}" ${c.state === 'loading' || c.state === 'error' ? 'disabled' : ''}>${playing ? '❚❚' : '▶'}</button>
      <button class="ico" data-au="restart" aria-label="Börja om" title="Börja om">⏮</button>
      <div class="ainfo"><b>${esc(c.name)}</b>${other ? ` <span class="mut">(slajd ${c.nr})</span>` : ''}
        <input type="range" data-f="seek" min="0" max="1000" value="${d ? c.el.currentTime / d * 1000 : 0}" aria-label="Var i ${esc(c.name)}">
        <span class="atime mut">${fmt(c.el.currentTime)} / ${fmt(d)}</span>
        ${c.state === 'loading' ? '<span class="mut"> · laddar ner…</span>' : c.state === 'stream' ? '<span class="warn"> · kunde inte laddas ner i förväg, spelas från nätet</span>' : ''}</div>
    </div>`
  }

  // Videor på slajden spelas på storbilden. Härifrån skickas bara play, paus och börja om.
  function videoHTML() {
    const vids = (slideObj?.obj.items || []).map((it, i) => [it, i]).filter(([it]) => it.type === 'video')
    if (!vids.length) return ''
    return `<div class="mhead"><b>Video på storbilden</b></div>` + vids.map(([it, i], k) => {
      const on = vstate[i] === 'play'
      const name = it.name || (it.embed ? `${{ youtube: 'YouTube', vimeo: 'Vimeo' }[it.embed.p] || ''}-video` : `Video ${k + 1}`)
      return `<div class="aclip${on ? ' playing' : ''}" data-vid="${i}">
        <button class="aplay" data-au="vplay" aria-label="Spela ${esc(name)}" title="Spela">▶</button>
        <button class="aplay paus" data-au="vpause" aria-label="Pausa ${esc(name)}" title="Pausa">❚❚</button>
        <button class="ico" data-au="vrestart" aria-label="Från början" title="Från början">⏮</button>
        <div class="ainfo"><b>${esc(name)}</b><span class="mut">${on ? 'spelar på storbilden' : vstate[i] === 'pause' ? 'pausad' : it.autoplay ? 'startar av sig själv när slajden visas' : 'redo'}${it.embed ? ' · från nätet' : ''}</span></div></div>`
    }).join('')
  }

  function draw() {
    onState()
    if (busy) { dirty = true; return }
    const all = [...clips.values()].filter(c => !c.board)
    // Låten i en trappa har egna knappar vid ledtrådarna. Här syns den bara om den spelar när man har gått vidare.
    const here = all.filter(c => c.slide === slideId && !c.trap)
    const other = all.filter(c => c.slide !== slideId && !c.el.paused)
    const vid = videoHTML()
    if (!clips.size && !vid) { panel.innerHTML = volPanel.innerHTML = ''; return }
    // En volym för både ljudfilerna och videon på storbilden
    volPanel.innerHTML = `<label class="mvolume"><b>Volym</b>
        <input type="range" data-f="vol" min="0" max="100" value="${Math.round(vol * 100)}" aria-label="Volym för ljud och video">
        <span class="vpct">${Math.round(vol * 100)} %</span></label>`
    if (!here.length && !other.length) { panel.innerHTML = vid; return }
    const ready = all.filter(c => c.state === 'ready').length
    panel.innerHTML = vid + `<div class="mhead"><span><b>Ljud</b> <span class="mut">${ready === all.length ? (all.length === 1 ? 'filen är nedladdad ✓' : `alla ${all.length} filer är nedladdade ✓`) : `laddar ner ${ready} av ${all.length}…`}</span></span>
        ${other.length + here.filter(c => !c.el.paused).length ? '<button class="sec small" data-au="stopall">Stoppa allt ljud</button>' : ''}</div>
      ${other.map(c => rowHTML(c, true)).join('')}
      ${here.map(c => rowHTML(c, false)).join('')}`
  }

  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-au]'); if (!b) return
    const vi = b.closest('[data-vid]')?.dataset.vid
    if (vi != null) {
      const cmd = { vrestart: 'restart', vpause: 'pause', vplay: 'play' }[b.dataset.au]
      vstate[vi] = cmd === 'pause' ? 'pause' : 'play'; draw()
      onVideo(+vi, cmd); return
    }
    const c = clips.get(b.closest('[data-clip]')?.dataset.clip)
    run(b.dataset.au, c)
  })
  // Samma knappar från panelen här och från en kopplad platta
  function run(cmd, c, v) {
    if (cmd === 'stopall') { clips.forEach(x => x.el.pause()); return draw() }
    if (cmd === 'board') return press(c)
    // Quizet är nollställt: alla ljud börjar om från början och räknas som ospelade igen
    if (cmd === 'rewind') { clips.forEach(x => { if (x.board) return; clearInterval(x.snip); x.el.pause(); if (x.el.currentTime) x.el.currentTime = 0 }); return draw() }
    if (cmd === 'vol') {
      if (!(v >= 0 && v <= 1)) return
      vol = v; localStorage.setItem('ljud-volym', vol); clips.forEach(setVol); onVolume(vol); return draw()
    }
    if (!c) return
    clearInterval(c.snip)
    // Trappan: spela de första v sekunderna och stanna sedan av sig själv
    if (cmd === 'snip') {
      if (!(v > 0)) return
      gainFor(c); c.el.currentTime = 0
      c.snip = setInterval(() => { if (c.el.currentTime >= v) { clearInterval(c.snip); c.el.pause() } }, 20)
      return c.el.play().then(() => { blocked = false }, e => { clearInterval(c.snip); blocked = e?.name === 'NotAllowedError'; draw() })
    }
    // Webbläsaren vägrar spela ljud innan någon har klickat på sidan. Då får plattan veta det.
    if (cmd === 'toggle') { if (c.el.paused) { gainFor(c); c.el.play().then(() => { blocked = false }, e => { blocked = e?.name === 'NotAllowedError'; draw() }) } else c.el.pause() }
    if (cmd === 'restart') { c.el.currentTime = 0; tick(c) }
    if (cmd === 'seek' && c.el.duration && v >= 0 && v <= 1) { c.el.currentTime = v * c.el.duration; tick(c) }
  }
  for (const box of [panel, volPanel]) box.addEventListener('input', e => {
    if (e.target.dataset.f === 'vol') {
      vol = e.target.value / 100; localStorage.setItem('ljud-volym', vol); clips.forEach(setVol)
      const p = volPanel.querySelector('.vpct'); if (p) p.textContent = `${Math.round(vol * 100)} %`
      onVolume(vol)
    }
    if (e.target.dataset.f === 'seek') { const c = clips.get(e.target.closest('[data-clip]')?.dataset.clip); if (c?.el.duration) c.el.currentTime = e.target.value / 1000 * c.el.duration }
  })
  for (const box of [panel, volPanel]) box.addEventListener('pointerdown', e => { if (e.target.matches('input[type=range]')) busy = true })
  const release = () => {
    if (!busy) return
    busy = false
    if (dirty) { dirty = false; draw() }
    onRelease()
  }
  window.addEventListener('pointerup', release); window.addEventListener('pointercancel', release)
  for (const box of [panel, volPanel]) box.addEventListener('change', release)   // tangentbord och skärmläsare
  // Mellanslag på en ljudknapp ska bara trycka på knappen, inte byta slajd
  for (const box of [panel, volPanel]) box.addEventListener('keydown', e => { if (e.key === ' ' || e.key.startsWith('Arrow')) e.stopPropagation() })

  // Läget som plattan visar: vad som spelar, hur långt det har kommit och volymen
  const state = () => ({ vol, blocked, clips: Object.fromEntries([...clips.values()].map(c => [c.id, { p: !c.el.paused && !c.fading, t: Math.round(c.el.currentTime * 10) / 10, d: Number.isFinite(c.el.duration) ? c.el.duration : null, s: c.state }])) })
  // Videoknapparna kan ha tryckts på en annan enhet: visa samma läge här
  function setMedia(m) {
    if (!m || m.n === lastN) return
    lastN = m.n
    if (m.i >= 0) { const s = m.cmd === 'pause' ? 'pause' : 'play'; if (vstate[m.i] !== s) { vstate[m.i] = s; draw() } }
  }
  // Ljud eller video på slajden som ingen har spelat än. Den gula knappen i Kör quiz erbjuder den först.
  function unplayed() {
    const v = (slideObj?.obj.items || []).findIndex((it, i) => it.type === 'video' && !it.autoplay && !vstate[i])
    if (v >= 0) return { kind: 'video', i: v, name: slideObj.obj.items[v].name || 'Visas på storbilden' }
    const here = [...clips.values()].filter(c => c.slide === slideId && !c.trap && c.state !== 'error')
    if (!here.length || here.some(c => !c.el.paused || c.el.currentTime > 0)) return null
    return here[0].state === 'loading' ? null : { kind: 'audio', id: here[0].id, name: here[0].name }
  }
  function playNext() {
    const m = unplayed(); if (!m) return
    if (m.kind === 'video') { vstate[m.i] = 'play'; draw(); onVideo(m.i, 'play') } else run('toggle', clips.get(m.id))
  }
  const playing = id => !!clips.get(id) && !clips.get(id).el.paused
  return { playing, setBoard, boardState, get blocked() { return blocked }, panel, volPanel, unplayed, playNext, load, setOut, playHere, setSlide, setMedia, state, command: m => run(m.cmd, clips.get(m.id), m.v), get size() { return clips.size }, get busy() { return busy }, get volume() { return vol } }
}
