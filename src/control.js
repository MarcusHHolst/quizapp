// Fjärrstyrningen: flera enheter (datorn, plattan, mobilen) kör samma Kör quiz samtidigt.
// Det mesta går via databasen, precis som förut. Det som inte finns där går genom ett "rum" i
// Supabase Realtime med ett hemligt namn som bara värdar och kopplade plattor får reda på:
//   - vilka enheter som är igång just nu
//   - ljudet, som alltid spelas från datorn även när man trycker på play på plattan
//   - småsaker som ska vara lika överallt, t.ex. vilken slajd som är förberedd
import QRCode from 'qrcode'
import { sb } from './supabase.js'
import { esc, nice, call } from './ui.js'

export const coarse = () => matchMedia('(pointer: coarse)').matches

// Upplägget: 'desk' (som alltid på datorn), 'pad' (liggande platta, två kolumner) eller 'mob' (en kolumn med flikar)
export function layoutNow() {
  const w = innerWidth, h = innerHeight
  if (!coarse()) return 'desk'
  return w >= 900 && w > h ? 'pad' : 'mob'
}

// Knapparna blir större när man använder fingret och kompakta med mus eller styrplatta.
// Bytet sker efter klicket, så att inget flyttar sig under fingret.
export function followPointer() {
  const set = on => document.body.classList.toggle('touch', on)
  set(coarse())
  document.addEventListener('pointerup', e => { if (e.pointerType) setTimeout(() => set(e.pointerType !== 'mouse'), 80) })
}

// Rummet. me: { kind: 'dator' | 'fjarr', device, big }
export function createControl({ me, onMsg, onPeers }) {
  const tab = Math.random().toString(36).slice(2, 10), at = Date.now()
  let ch = null, room = null, joined = false
  const state = { tab, at, ...me }
  const peers = () => joined ? Object.values(ch?.presenceState?.() || {}).flat().filter(p => p?.tab) : []
  // Datorn går först, helst den som har öppnat storbilden, sedan den som varit med längst
  const rank = (a, b) => (b.kind === 'dator') - (a.kind === 'dator') || !!b.big - !!a.big || a.at - b.at
  return {
    tab, peers,
    join(name) {
      if (!name || name === room) return
      room = name; joined = false
      if (ch) sb.removeChannel(ch)
      const mine = ch = sb.channel(`fjarr-${name}`, { config: { presence: { key: tab }, broadcast: { self: false } } })
      mine.on('broadcast', { event: 'm' }, ({ payload: p }) => { if (p && (!p.to || p.to === tab)) onMsg(p) })
        .on('presence', { event: 'sync' }, () => onPeers(peers()))
        .subscribe(s => {
          if (mine !== ch) return
          joined = s === 'SUBSCRIBED'
          if (joined) { mine.track({ ...state }); mine.send({ type: 'broadcast', event: 'm', payload: { type: 'ask', from: tab } }) }
          onPeers(peers())
        })
    },
    set(part) {
      if (Object.keys(part).every(k => state[k] === part[k])) return
      Object.assign(state, part); if (joined) ch.track({ ...state })
    },
    send(msg) { if (joined) ch.send({ type: 'broadcast', event: 'm', payload: { ...msg, from: tab } }) },
    // Datorn som spelar ljudet, eller null om ingen dator är igång
    player: () => peers().filter(p => p.kind === 'dator').sort(rank)[0] || null,
    // Bara en enhet sköter det som sker av sig själv (stänga när tiden är ute, rätta Skriv först)
    leads: () => { const p = peers().sort(rank)[0]; return !p || p.tab === tab },
    leave() { if (ch) sb.removeChannel(ch); ch = null; joined = false; room = null }
  }
}

// Ljudpanelen på plattan. Ser ut som datorns, men trycken skickas till datorn som spelar.
const fmt = s => !Number.isFinite(s) ? '–:––' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
export function createRemoteMixer({ player, send, onVideo }) {
  const panel = document.createElement('div'); panel.className = 'mixer'
  const volPanel = document.createElement('div'); volPanel.className = 'volpanel'
  let st = null, clips = [], board = 0, slide = null, vids = [], vstate = {}, lastN = null, busy = false, volT = null, volAt = 0, seen = '', seenVol = ''
  const cmd = m => { const p = player(); if (p) send({ type: 'audio', to: p.tab, ...m }) }
  const row = (c, other) => {
    const s = st?.clips?.[c.id] || {}, dis = !player() || !st || s.s === 'loading' ? 'disabled' : ''
    return `<div class="aclip${s.p ? ' playing' : ''}" data-clip="${esc(c.id)}">
      <button class="aplay" data-au="toggle" aria-label="${s.p ? 'Pausa' : 'Spela'} ${esc(c.name)}" ${dis}>${s.p ? '❚❚' : '▶'}</button>
      <button class="ico" data-au="restart" aria-label="Börja om" ${dis}>⏮</button>
      <div class="ainfo"><b>${esc(c.name)}</b>${other ? ` <span class="mut">(slajd ${c.nr})</span>` : ''}
        <input type="range" data-f="seek" min="0" max="1000" value="${s.d ? s.t / s.d * 1000 : 0}" aria-label="Var i ${esc(c.name)}" ${dis}>
        <span class="atime mut">${fmt(s.t || 0)} / ${fmt(s.d)}</span>${s.s === 'loading' ? '<span class="mut"> · datorn laddar ner…</span>' : ''}</div></div>`
  }
  function draw() {
    if (busy) return
    const here = clips.filter(c => c.slide === slide && !c.trap), other = clips.filter(c => c.slide !== slide && st?.clips?.[c.id]?.p)
    const v = Math.round((st?.vol ?? 1) * 100)
    const vol = clips.length || vids.length || board ? `<label class="mvolume"><b>Volym</b><input type="range" data-f="vol" min="0" max="100" value="${v}" aria-label="Volym för ljud och video" ${player() ? '' : 'disabled'}><span class="vpct">${v} %</span></label>` : ''
    if (vol !== seenVol) { seenVol = vol; volPanel.innerHTML = vol }
    if (!here.length && !other.length && !vids.length) { panel.innerHTML = ''; seen = ''; return }
    const html = `${player() ? '' : '<p class="warn">Datorn är inte igång med Kör quiz, så ljudet kan inte spelas härifrån.</p>'}
      ${st?.blocked ? '<p class="warn">Datorn behöver ett klick innan den får spela ljud. Klicka en gång i Kör quiz på datorn.</p>' : ''}
      ${clips.some(c => st?.clips?.[c.id]?.p) ? '<div class="mhead"><button class="sec small" data-au="stopall">Stoppa allt ljud</button></div>' : ''}
      ${vids.map(([it, i], k) => `<div class="aclip${vstate[i] === 'play' ? ' playing' : ''}" data-vid="${i}">
        <button class="aplay" data-au="play" aria-label="Spela videon">▶</button><button class="aplay paus" data-au="pause" aria-label="Pausa videon">❚❚</button>
        <button class="ico" data-au="restart" aria-label="Från början">⏮</button>
        <div class="ainfo"><b>${esc(it.name || `Video ${k + 1}`)}</b><span class="mut">${vstate[i] === 'play' ? 'spelar på storbilden' : vstate[i] === 'pause' ? 'pausad' : 'redo'}</span></div></div>`).join('')}
      ${[...other.map(c => row(c, true)), ...here.map(c => row(c))].join('')}
      ${clips.length ? '<p class="mut small">Ljudet spelas från datorn.</p>' : ''}`
    if (html !== seen) { seen = html; panel.innerHTML = html }
  }
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-au]'); if (!b) return
    const i = b.closest('[data-vid]')?.dataset.vid
    if (i != null) { vstate[i] = b.dataset.au === 'pause' ? 'pause' : 'play'; draw(); onVideo(+i, b.dataset.au); return }
    cmd({ cmd: b.dataset.au, id: b.closest('[data-clip]')?.dataset.clip })
  })
  for (const box of [panel, volPanel]) box.addEventListener('input', e => {
    const f = e.target.dataset.f, v = e.target.value
    if (f !== 'vol') return
    if (st) st.vol = v / 100
    volPanel.querySelector('.vpct').textContent = `${v} %`
    clearTimeout(volT); volT = setTimeout(() => { volAt = Date.now(); cmd({ cmd: 'vol', v: v / 100 }) }, Math.max(0, 150 - (Date.now() - volAt)))
  })
  for (const box of [panel, volPanel]) box.addEventListener('change', e => { if (e.target.dataset.f === 'seek') cmd({ cmd: 'seek', id: e.target.closest('[data-clip]').dataset.clip, v: e.target.value / 1000 }) })
  for (const box of [panel, volPanel]) box.addEventListener('pointerdown', e => { if (e.target.matches('input[type=range]')) busy = true })
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { if (busy) { busy = false; setTimeout(draw, 400) } })
  // Samma som i audio.js: det som inte har spelats än på slajden
  const unplayed = () => {
    const v = vids.find(([it, i]) => !it.autoplay && !vstate[i])
    if (v) return { kind: 'video', i: v[1], name: v[0].name || 'Visas på storbilden' }
    if (!player() || !st) return null
    const here = clips.filter(c => c.slide === slide && !c.trap), s = c => st.clips?.[c.id] || {}
    if (!here.length || here.some(c => s(c).p || s(c).t > 0) || !['ready', 'stream'].includes(s(here[0]).s)) return null
    return { kind: 'audio', id: here[0].id, name: here[0].name }
  }
  const playNext = () => {
    const m = unplayed(); if (!m) return
    if (m.kind === 'video') { vstate[m.i] = 'play'; draw(); onVideo(m.i, 'play') } else cmd({ cmd: 'toggle', id: m.id })
  }
  return {
    panel, volPanel, unplayed, playNext, draw, command: cmd,
    setBoard(list) { board = list.length; draw() },
    boardState: id => { const s = st?.clips?.[id]; return !s || s.s === 'loading' ? 'loading' : s.p ? 'on' : 'off' },
    get blocked() { return !!st?.blocked },
    get volume() { return st?.vol }, get busy() { return busy },
    load(list) { clips = list; draw() },
    setState(s) { st = s; draw() },
    setSlide(id, obj, media) {
      if (id !== slide) { slide = id; vstate = {}; (obj?.items || []).forEach((it, i) => { if (it.type === 'video' && it.autoplay) vstate[i] = 'play' }) }
      vids = (obj?.items || []).map((it, i) => [it, i]).filter(([it]) => it.type === 'video')
      if (media && media.n !== lastN) { lastN = media.n; if (media.i >= 0) vstate[media.i] = media.cmd === 'pause' ? 'pause' : 'play' }
      draw()
    }
  }
}

// ---------- Datorn: QR-kod och kod för att koppla en platta, och listan över kopplade ----------
export function devicePanel(quizId, { full, onChange }) {
  const panel = document.createElement('div'); panel.className = 'devpanel'
  let open = false, code = null, until = 0, list = [], online = new Set(), me = null, armed = null, err = '', loading = false
  const url = c => `${location.origin}/?fjarr=${c}`
  async function newCode() {
    if (loading) return
    loading = true; err = ''
    const { data, error } = await sb.rpc('create_host_code', { p_quiz: quizId })
    loading = false
    if (error) { err = nice(error); code = null } else { code = data.code; until = Date.now() + data.secs * 1000 }
    if (!open) { cancel(); return }
    draw()
  }
  const cancel = () => { if (code) { code = null; sb.rpc('cancel_host_code', { p_quiz: quizId }).then(() => {}, () => {}) } }
  function draw() {
    const rows = list.map(d => `<li><span class="ddot${online.has(d.id) ? ' on' : ''}"></span><span class="dname">${esc(d.name)}${d.id === me ? ' (den här)' : ''} <small class="mut">${online.has(d.id) ? 'ansluten' : 'inte öppen just nu'}</small></span>
      ${full || d.id === me ? `<button class="${armed === d.id ? 'veto' : 'sec'} small" data-dev="${d.id}">${armed === d.id ? 'Säker? Tryck igen' : 'Koppla bort'}</button>` : ''}</li>`).join('')
    panel.innerHTML = `${open ? `<div class="devnew">${code ? `<img alt="QR-kod för att koppla en platta" width="180" height="180"><div>
          <p><b>Skanna med plattan eller mobilen</b> som ska styra quizet.</p>
          <p class="mut">Eller gå till <b>${esc(location.host)}/?fjarr</b> och skriv</p>
          <p class="devcode">${code.slice(0, 4)} ${code.slice(4)}</p>
          <p class="mut small">Koden fungerar en gång. En ny visas om <span class="devleft"></span>. Visa den bara för er värdar.</p></div>`
        : `<p class="mut">${err ? `<span class="err">${esc(err)}</span>` : 'Skapar en kod…'}</p>`}</div>` : ''}
      ${rows ? `<ul class="devlist">${rows}</ul>` : open ? '<p class="mut small">Ingen platta är kopplad än.</p>' : ''}`
    if (code && open) QRCode.toDataURL(url(code), { margin: 1, width: 360 }).then(u => { const i = panel.querySelector('img'); if (i) i.src = u })
    tick()
  }
  function tick() {
    const el = panel.querySelector('.devleft'); if (!el) return
    const s = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    if (!s) newCode()
  }
  setInterval(tick, 1000)
  panel.addEventListener('click', async e => {
    const id = e.target.closest('[data-dev]')?.dataset.dev; if (!id) return
    if (armed !== id) { armed = id; draw(); setTimeout(() => { if (armed === id) { armed = null; draw() } }, 4000); return }
    armed = null
    try { await call('drop_host_device', { p_device: id }) } catch {}
    onChange()
  })
  return {
    panel,
    get open() { return open },
    toggle() { open = !open; if (open) { code = null; newCode() } else cancel(); draw() },
    set(devices, onlineIds, myId) {
      const more = devices.some(d => !list.some(x => x.id === d.id && x.at === d.at)) && list !== devices
      const key = JSON.stringify([devices, [...onlineIds].sort(), myId])
      if (key === this.key) return
      const first = !this.key
      this.key = key; list = devices; online = onlineIds; me = myId
      if (more && open && !first) newCode()   // koden är använd: visa en ny till nästa platta
      draw()
    }
  }
}

// ---------- Plattan: /?fjarr eller /?fjarr=KOD ----------
const SAVED = 'quizahoy-fjarr'
export const savedRemote = () => { try { const s = JSON.parse(localStorage.getItem(SAVED)); return s?.until > Date.now() ? s : null } catch { return null } }
export const forgetRemote = () => localStorage.removeItem(SAVED)

function deviceName() {
  const u = navigator.userAgent
  if (/iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/iPhone/.test(u)) return 'iPhone'
  if (/Android/.test(u)) return /Mobile/.test(u) ? 'Android-mobil' : 'Android-platta'
  return 'Dator'
}

export async function pairPage(app, code) {
  const { ensurePlayer } = await import('./supabase.js')
  const gone = new URLSearchParams(location.search).has('slut'), s = savedRemote()
  document.body.classList.remove('wide')
  app.innerHTML = `<p class="kick">Fjärrkontroll</p>
    <h1>${gone ? 'Den här enheten är bortkopplad' : 'Styr quizet härifrån'}</h1>
    <p>${gone ? 'Vill du styra igen? Visa en ny kod på datorn och koppla på nytt.' : 'Öppna Kör quiz på datorn och tryck på <b>Meny</b> och sedan <b>Visa kod</b>. Där står koden.'}</p>
    ${s && !gone ? `<a class="pri btn" href="/?vard&quiz=${encodeURIComponent(s.quiz)}">Fortsätt styra ${esc(s.title || 'quizet')}</a>` : ''}
    <form id="pf"><label for="pc">Koden från datorn</label>
      <input id="pc" class="pcode" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" value="${esc(code || '')}" required>
      <label for="pn">Vad ska enheten heta?</label><input id="pn" maxlength="40" value="${esc(deviceName())}">
      <button class="pri" id="pg">Koppla och börja styra</button></form>
    <div id="pm"></div>`
  document.getElementById('pf').addEventListener('submit', async e => {
    e.preventDefault()
    const go = document.getElementById('pg'), msg = document.getElementById('pm')
    go.disabled = true; msg.innerHTML = ''
    try {
      await ensurePlayer()
      const { data, error } = await sb.rpc('claim_host_code', { p_code: document.getElementById('pc').value, p_name: document.getElementById('pn').value })
      if (error) throw error
      localStorage.setItem(SAVED, JSON.stringify({ quiz: data.quiz, title: data.title, until: Date.now() + 12 * 3600e3 }))
      location.replace(`/?vard&quiz=${encodeURIComponent(data.quiz)}`)
    } catch (x) { msg.innerHTML = `<p class="err">${esc(nice(x))}</p>`; go.disabled = false }
  })
}
