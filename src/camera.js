// Kameran: en telefon (Android eller iPhone) skannar en QR-kod och skickar sin kamerabild
// direkt till storbildsfönstret med WebRTC, samma teknik som i videosamtal. Inget ljud.
// Kör quiz tar emot en egen, mindre kopia, så att värdarna ser livebilden innan den visas på storbilden.
// Supabase Realtime används bara för att telefonen och mottagarna ska hitta varandra.
// Koden i QR:en (token) finns bara hos värddatorn och är en del av kanalens namn. Den som inte har skannat
// hittar därför inte kanalen, och kan varken lyssna eller skicka bild till storbilden.
import { sb } from './supabase.js'
import { keepAwake } from './screen.js'

const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] }
const rid = () => Math.random().toString(36).slice(2, 10)

const tokenKey = quizId => `kamerakod-${quizId}`
// Värddatorns hemliga kod för kameran i ett quiz (storbilden i samma webbläsare läser samma)
export function camToken(quizId) {
  const k = tokenKey(quizId)
  let t = localStorage.getItem(k)
  if (!t) { t = crypto.randomUUID().replaceAll('-', ''); localStorage.setItem(k, t) }
  return t
}
// En kopplad platta får koden från datorn, så att båda talar med samma telefon och storbild
export const setCamToken = (quizId, t) => localStorage.setItem(tokenKey(quizId), t)

function signal(quizId, token, onMsg) {
  const ch = sb.channel(`kamera-${quizId}-${token}`, { config: { broadcast: { self: false } } })
  let ready = false; const queue = []
  ch.on('broadcast', { event: 'cam' }, ({ payload }) => { if (payload) onMsg(payload) })
  ch.subscribe(s => { if (s === 'SUBSCRIBED') { ready = true; queue.splice(0).forEach(send); onMsg({ type: '_joined' }) } })
  const send = m => ready ? ch.send({ type: 'broadcast', event: 'cam', payload: m }) : queue.push(m)
  return { send, close: () => { try { sb.removeChannel?.(ch) } catch {} } }
}

// ---------- Hur hålls telefonen? ----------
// Webbläsaren vrider kamerabilden efter hur skärmen står. Är skärmen låst i stående läge (appen på
// hemskärmen eller telefonens egen spärr) kommer bilden på sidan när man håller telefonen vågrätt.
// Därför läser telefonen av lutningen själv och talar om för storbilden hur bilden ska vridas.
const screenAngle = () => screen.orientation?.angle ?? ((window.orientation || 0) + 360) % 360

// Hur telefonen hålls: 0 stående, 90 vriden åt vänster, 180 upp och ner, 270 vriden åt höger. null = går inte att avgöra
export function posture(beta, gamma) {
  if (beta == null || gamma == null) return null
  const b = beta * Math.PI / 180, g = gamma * Math.PI / 180
  const x = -Math.cos(b) * Math.sin(g), y = Math.sin(b)   // var "uppåt" finns, sett från telefonen
  const ax = Math.abs(x), ay = Math.abs(y)
  if (Math.max(ax, ay) < 0.5 || Math.max(ax, ay) < 1.5 * Math.min(ax, ay)) return null   // ligger platt eller snett
  return ax > ay ? (x > 0 ? 90 : 270) : (y > 0 ? 0 : 180)
}

// Grader medurs som storbilden ska vrida bilden. Selfiekameran är spegelvänd och vrids därför åt andra hållet.
export function turnFor(held, angle, front) {
  const d = (held - angle + 360) % 360
  return front ? d : (360 - d) % 360
}

function watchTurn(isFront, onTurn) {
  let held = screenAngle(), turn = 0, was = held, timer = null
  const now = () => turnFor(held, screenAngle(), isFront())
  // Vänta lite, så att telefonen hinner vrida skärmen själv om den inte är låst
  const done = () => { timer = null; if (now() !== turn || held !== was) { turn = now(); was = held; onTurn() } }
  let key = ''
  const check = () => {
    const k = `${held} ${now()}`
    if (k === key) return
    key = k; clearTimeout(timer); timer = setTimeout(done, 700)
  }
  addEventListener('deviceorientation', e => { const p = posture(e.beta, e.gamma); if (p != null) held = p; check() })
  const turned = () => { held = screenAngle(); check() }
  if (screen.orientation?.addEventListener) screen.orientation.addEventListener('change', turned)
  else addEventListener('orientationchange', turned)
  return { get turn() { return turn }, get sideways() { return held % 180 === 90 }, check }
}

// ---------- Mottagarna: storbilden ('screen') och Kör quiz ('host') ----------
export function cameraReceiver(quizId, video, onStatus = () => {}, { role = 'screen', onMsg = () => {} } = {}) {
  const id = rid()
  let pc = null, phone = null, pending = []
  const connected = () => pc?.connectionState === 'connected'
  const setTurn = t => { video.dataset.turn = [90, 180, 270].includes(t) ? t : 0 }
  const say = (type, more) => sig.send({ type, from: id, role, ...more })
  const status = () => say('status', { connected: connected() })
  const drop = () => { try { pc?.close() } catch {}; pc = null; phone = null; pending = []; video.srcObject = null; onStatus('closed'); status() }
  const sig = signal(quizId, camToken(quizId), async m => {
    if (m.type === '_joined') { say('ready-all'); status() }
    if (m.type === 'ask') return status()
    if (m.type === 'hello' && (!m.to || m.to === id)) return say('ready', { to: m.from })
    if (m.type === 'offer' && m.to === id) {
      // En ny telefon tar över från den förra
      if (phone && phone !== m.from) say('taken', { to: phone })
      try { pc?.close() } catch {}
      phone = m.from; pending = []; setTurn(m.turn)
      const mine = pc = new RTCPeerConnection(ICE)
      mine.ontrack = e => { video.srcObject = e.streams[0] || new MediaStream([e.track]); video.play().catch(() => {}) }
      mine.onicecandidate = e => e.candidate && say('ice', { to: m.from, cand: e.candidate.toJSON() })
      mine.onconnectionstatechange = () => { if (mine === pc) { onStatus(mine.connectionState); status() } }
      await mine.setRemoteDescription(m.sdp)
      const ans = await mine.createAnswer(); await mine.setLocalDescription(ans)
      if (mine !== pc) return
      say('answer', { to: m.from, sdp: mine.localDescription.toJSON() })
      for (const c of pending.splice(0)) await mine.addIceCandidate(c).catch(() => {})
      return
    }
    if (m.type === 'ice' && m.from === phone && m.to === id) {
      if (pc?.remoteDescription) await pc.addIceCandidate(m.cand).catch(() => {}); else pending.push(m.cand)
    }
    if (m.type === 'turn' && m.from === phone) return setTurn(m.turn)
    if (m.type === 'bye' && m.from === phone) drop()
    onMsg(m)
  })
  const bye = () => say('gone')
  addEventListener('pagehide', bye)
  return { get connected() { return connected() }, send: sig.send, close() { removeEventListener('pagehide', bye); bye(); try { pc?.close() } catch {}; pc = null; video.srcObject = null; setTimeout(sig.close, 300) } }
}

// ---------- Kör quiz: livebilden, och är storbilden öppen? ----------
// screen: true/false, eller null innan vi vet. phone: telefonen är ansluten hit eller till storbilden.
export function cameraWatch(quizId, video, onChange) {
  const now = { live: false, phone: false, screen: null }
  let heard = 0, onScreen = false, last = ''
  const started = Date.now()
  const update = () => {
    now.screen = heard && Date.now() - heard < 12000 ? true : Date.now() - started < 4000 ? null : false
    now.phone = now.live || (now.screen && onScreen)
    const k = JSON.stringify(now)
    if (k !== last) { last = k; onChange({ ...now }) }
  }
  const rec = cameraReceiver(quizId, video, s => { now.live = s === 'connected'; update() }, {
    role: 'host',
    onMsg: m => {
      if (m.type === '_joined') rec.send({ type: 'ask' })
      if (m.role !== 'screen') return
      if (m.type === 'gone') { heard = 0; onScreen = false } else heard = Date.now()
      if (m.type === 'status') onScreen = !!m.connected
      update()
    }
  })
  const timer = setInterval(() => { rec.send({ type: 'ask' }); update() }, 5000)
  setTimeout(update, 4100)
  return { close() { clearInterval(timer); rec.close() } }
}
export const cameraUrl = (quizId, code) => `${location.origin}/?kamera=${camToken(quizId)}${code && code !== 'test' ? '&quiz=' + encodeURIComponent(code) : ''}`

// ---------- Telefonen skickar ----------
export async function cameraPage(app, quizCode, token) {
  document.body.classList.add('campage')
  app.innerHTML = '<p class="mut">Startar…</p>'
  const { data } = await sb.rpc('public_display', { p_quiz_code: quizCode })
  if (!data?.quiz_id) { app.innerHTML = '<h1>Hittar inte quizet</h1><p>Skanna QR-koden i Kör quiz igen.</p>'; return }
  const quizId = data.quiz_id, me = rid()
  let facing = 'environment', stream = null, live = false, since = 0
  const peers = new Map()   // mottagarna: id -> { pc, role, pending, sender, at }
  app.innerHTML = `<div class="camwrap">
      <video id="pv" playsinline muted autoplay></video>
      <div class="camui"><p id="cst" class="camst">Tryck på Starta så visas kameran på storbilden</p>
        <div class="row"><button class="pri" id="go">▶ Starta</button><button class="sec" id="flip">🔄 Byt kamera</button></div>
        <p class="mut">Inget ljud skickas. Håll telefonen vågrätt så fyller bilden storbilden. Håll skärmen tänd medan du filmar.</p></div></div>`
  const $ = id => document.getElementById(id), st = t => { $('cst').innerHTML = t }
  // Många Android-telefoner kan inte ha två kameror öppna samtidigt. Därför stängs den gamla
  // kameran först, och sedan provas den nya på flera sätt: exakt riktning, sedan nästa kamera i listan.
  const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
  const open = video => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, ...video } })
  const idOf = s => s?.getVideoTracks()[0]?.getSettings().deviceId
  async function getCam(flip = false) {
    const oldId = idOf(stream)
    stream?.getTracks().forEach(t => t.stop())
    let s = null
    const tries = flip ? [{ facingMode: { exact: facing } }, 'next', { facingMode: facing }] : [{ facingMode: { ideal: facing } }]
    for (const t of tries) {
      try {
        if (t === 'next') {
          const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId)
          if (cams.length < 2) continue
          const i = cams.findIndex(d => d.deviceId === oldId)
          s = await open({ deviceId: { exact: cams[(i + 1) % cams.length].deviceId } })
        } else s = await open(t)
        if (!flip || !oldId || idOf(s) !== oldId) break
        s.getTracks().forEach(x => x.stop()); s = null   // samma kamera som förut: prova nästa sätt
      } catch { s = null }
    }
    if (!s) s = await open(oldId ? { deviceId: { exact: oldId } } : { facingMode: { ideal: facing } })   // tillbaka till den gamla
    stream = s; $('pv').srcObject = s
    const fm = s.getVideoTracks()[0].getSettings().facingMode
    if (fm) facing = fm === 'user' ? 'user' : 'environment'
    $('pv').style.transform = facing === 'user' ? 'scaleX(-1)' : ''   // selfie visas spegelvänd bara på telefonen
    for (const p of peers.values()) await p.sender.replaceTrack(s.getVideoTracks()[0])
    return !oldId || idOf(s) !== oldId
  }
  const linked = role => [...peers.values()].some(p => (!role || p.role === role) && p.pc.connectionState === 'connected')
  function show() {
    if (!live) return
    const how = tilt.sideways ? 'vågrätt' : 'stående'
    st(linked('screen') ? `<b>✓ Skickar till storbilden, ${how}</b>`
      : linked() ? `<b>✓ Syns i Kör quiz, ${how}.</b> Storbilden är inte öppen än.`
      : Date.now() - since > 8000 ? 'Hittar inte storbilden än. Är Kör quiz och storbilden öppna på värddatorn?' : 'Letar efter storbilden…')
  }
  const tilt = watchTurn(() => facing === 'user', () => { if (live) { sig.send({ type: 'turn', from: me, turn: tilt.turn }); show() } })
  const drop = id => { const p = peers.get(id); if (p) { peers.delete(id); try { p.pc.close() } catch {} } }
  const stop = txt => { live = false; for (const id of [...peers.keys()]) drop(id); $('go').textContent = '▶ Starta'; st(txt) }
  const sig = signal(quizId, token, async m => {
    if (m.type === '_joined') { if (live) sig.send({ type: 'hello', from: me }); return }
    if (!live) return
    // En mottagare har (om)startat, eller svarar på vårt hej
    if (m.type === 'ready-all') return offer(m.from, m.role)
    if (m.type === 'gone') { drop(m.from); return show() }
    if (m.to !== me) return
    if (m.type === 'taken') return stop('En annan telefon har tagit över. Tryck på Starta om du vill filma härifrån igen.')
    const p = peers.get(m.from)
    if (m.type === 'ready' && (!p || (p.pc.connectionState !== 'connected' && Date.now() - p.at > 8000))) return offer(m.from, m.role)
    if (!p) return
    if (m.type === 'answer' && p.pc.signalingState === 'have-local-offer') {
      await p.pc.setRemoteDescription(m.sdp)
      for (const c of p.pending.splice(0)) await p.pc.addIceCandidate(c).catch(() => {})
    }
    if (m.type === 'ice') { if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.cand).catch(() => {}); else p.pending.push(m.cand) }
  })
  async function offer(id, role) {
    drop(id)
    const pc = new RTCPeerConnection(ICE), p = { pc, role, pending: [], at: Date.now() }
    peers.set(id, p)
    // Kör quiz får en mindre bild, så att storbilden alltid har företräde på nätet
    p.sender = pc.addTransceiver(stream.getVideoTracks()[0], { direction: 'sendonly', streams: [stream],
      sendEncodings: [role === 'host' ? { scaleResolutionDownBy: 2, maxBitrate: 500000 } : {}] }).sender
    pc.onicecandidate = e => e.candidate && sig.send({ type: 'ice', from: me, to: id, cand: e.candidate.toJSON() })
    pc.onconnectionstatechange = () => {
      if (peers.get(id) !== p) return
      const s = pc.connectionState
      if (s === 'failed') drop(id)
      if (s === 'disconnected') setTimeout(() => { if (peers.get(id) === p && pc.connectionState !== 'connected') { drop(id); if (live) sig.send({ type: 'hello', from: me, to: id }); show() } }, 2000)
      show()
    }
    const o = await pc.createOffer(); await pc.setLocalDescription(o)
    if (peers.get(id) === p) sig.send({ type: 'offer', from: me, to: id, turn: tilt.turn, sdp: pc.localDescription.toJSON() })
  }
  // Saknas storbilden: hälsa igen då och då tills den svarar
  setInterval(() => { if (live && !linked('screen')) { sig.send({ type: 'hello', from: me }); show() } }, 5000)
  $('go').onclick = async () => {
    if (live) { sig.send({ type: 'bye', from: me }); stop('Stoppad'); return }
    // iPhone frågar först om sidan får känna av hur telefonen hålls. Ett nej gör inget, då gäller skärmens läge.
    try { await window.DeviceOrientationEvent?.requestPermission?.() } catch {}
    try { await getCam() } catch { st('<span class="err">Fick inte använda kameran. Tillåt kameran för den här sidan i webbläsarens inställningar.</span>'); return }
    live = true; since = Date.now(); $('go').textContent = '■ Stoppa'; show(); keepAwake()
    sig.send({ type: 'hello', from: me })
  }
  $('flip').onclick = async () => {
    facing = facing === 'environment' ? 'user' : 'environment'
    if (!stream) return
    const b = $('flip'); b.disabled = true
    try { if (!(await getCam(true))) st('Hittade ingen annan kamera på telefonen') }
    catch { st('<span class="err">Kunde inte byta kamera. Tryck på Stoppa och sedan Starta.</span>') }
    tilt.check(); b.disabled = false
  }
  addEventListener('pagehide', () => live && sig.send({ type: 'bye', from: me }))
}
