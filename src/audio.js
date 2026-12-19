// Ljudspelaren i Kör quiz. Alla ljudfiler laddas ner i förväg när quizet öppnas,
// så att ett hack i wifi aldrig hörs. Ljudet spelas från värddatorn som vanligt
// ljud i webbläsaren och tar inte över något annat (Spotify spelar vidare som vanligt).
import { esc } from './ui.js'
import { audioClips } from './slides.js'

const fmt = s => !Number.isFinite(s) ? '–:––' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function createMixer({ onVideo = () => {} } = {}) {
  const clips = new Map()   // id -> { id, name, url, slide, nr, el: Audio, state: 'loading'|'ready'|'stream'|'error' }
  const panel = document.createElement('div')
  panel.className = 'mixer'
  let slideId = null, slideObj = null, vstate = {}, vol = Number(localStorage.getItem('ljud-volym') ?? 1)

  // Hämta filen helt till datorns minne. Går det inte spelas den direkt från nätet i stället.
  async function fetchClip(c) {
    c.state = 'loading'; draw()
    try {
      const r = await fetch(c.url); if (!r.ok) throw new Error(r.status)
      c.el.src = URL.createObjectURL(await r.blob()); c.state = 'ready'
    } catch { c.el.src = c.url; c.el.preload = 'auto'; c.state = 'stream' }
    draw()
  }

  function load(deck) {
    const list = audioClips(deck), seen = new Set()
    for (const a of list) {
      seen.add(a.id)
      const c = clips.get(a.id)
      if (c) { Object.assign(c, { name: a.name, slide: a.slide, nr: a.nr }); if (c.url === a.url) continue; c.el.pause() }
      const el = new Audio(); el.volume = vol
      const n = { ...a, el, state: 'loading' }
      for (const ev of ['play', 'pause', 'ended', 'loadedmetadata']) el.addEventListener(ev, draw)
      el.addEventListener('timeupdate', () => tick(n))
      clips.set(a.id, n); fetchClip(n)
    }
    for (const [id, c] of clips) if (!seen.has(id) && c.el.paused) { if (c.el.src.startsWith('blob:')) URL.revokeObjectURL(c.el.src); clips.delete(id) }
    draw()
  }

  function setSlide(id, obj) {
    const key = JSON.stringify(obj?.items?.filter(i => i.type === 'video') || [])
    if (id !== slideId) { vstate = {}; (obj?.items || []).forEach((it, i) => { if (it.type === 'video' && it.autoplay) vstate[i] = 'play' }) }
    if (id !== slideId || key !== slideObj?.key) { slideId = id; slideObj = obj ? { obj, key } : null; draw() }
  }

  // Uppdatera bara tidslinjen medan ljudet spelar, så man kan dra i den utan att den hoppar
  function tick(c) {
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
    return `<div class="mhead"><b>🎬 Video på storbilden</b></div>` + vids.map(([it, i], k) => {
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
    const all = [...clips.values()]
    const here = all.filter(c => c.slide === slideId)
    const other = all.filter(c => c.slide !== slideId && !c.el.paused)
    const vid = videoHTML()
    if (!all.length) { panel.innerHTML = vid; return }
    const ready = all.filter(c => c.state === 'ready').length
    panel.innerHTML = vid + `<div class="mhead"><span><b>🔊 Ljud</b> <span class="mut">${ready === all.length ? (all.length === 1 ? 'filen är nedladdad ✓' : `alla ${all.length} filer är nedladdade ✓`) : `laddar ner ${ready} av ${all.length}…`}</span></span>
        <span class="mvol">${other.length + here.filter(c => !c.el.paused).length ? '<button class="sec small" data-au="stopall">■ Stoppa allt</button>' : ''}
        <label class="mut">Volym <input type="range" data-f="vol" min="0" max="100" value="${Math.round(vol * 100)}" aria-label="Volym"></label></span></div>
      ${other.map(c => rowHTML(c, true)).join('')}
      ${here.map(c => rowHTML(c, false)).join('') || (other.length ? '' : '<p class="mut">Inget ljud på den här slajden.</p>')}`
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
    if (b.dataset.au === 'stopall') { clips.forEach(x => x.el.pause()); return draw() }
    if (!c) return
    if (b.dataset.au === 'toggle') c.el.paused ? c.el.play().catch(() => {}) : c.el.pause()
    if (b.dataset.au === 'restart') { c.el.currentTime = 0; tick(c) }
  })
  panel.addEventListener('input', e => {
    if (e.target.dataset.f === 'vol') { vol = e.target.value / 100; localStorage.setItem('ljud-volym', vol); clips.forEach(c => { c.el.volume = vol }) }
    if (e.target.dataset.f === 'seek') { const c = clips.get(e.target.closest('[data-clip]')?.dataset.clip); if (c?.el.duration) c.el.currentTime = e.target.value / 1000 * c.el.duration }
  })
  // Mellanslag på en ljudknapp ska bara trycka på knappen, inte byta slajd
  panel.addEventListener('keydown', e => { if (e.key === ' ' || e.key.startsWith('Arrow')) e.stopPropagation() })

  return { panel, load, setSlide, get size() { return clips.size } }
}
